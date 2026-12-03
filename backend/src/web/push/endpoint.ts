import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

/**
 * Push endpoint check (SSRF guard, docs/web/PLAN.md PS 3): the backend only ever sends to
 * - https on port 443 of a known push service (FCM, Mozilla, Windows, Apple), no user/password in the URL;
 * - after DNS resolution, never to a private, loopback, link-local, CGNAT, multicast or unspecified address
 *   (every resolved address is checked; the request is then pinned to the checked one);
 * - redirects are never followed (see sender.ts).
 * Only with AIOT_E2E=1 is a fake push service on http(s)://127.0.0.1 or localhost accepted.
 */
const PUSH_HOSTS: { exact?: string; suffix?: string }[] = [
  { exact: 'fcm.googleapis.com' }, { exact: 'android.googleapis.com' },          // Chrome, Edge on Android
  { exact: 'updates.push.services.mozilla.com' }, { suffix: '.push.services.mozilla.com' }, // Firefox
  { suffix: '.notify.windows.com' },                                              // Edge on Windows (WNS)
  { exact: 'web.push.apple.com' }, { suffix: '.push.apple.com' },                 // Safari, iPhone/iPad PWA
];
const MAX_ENDPOINT = 1024;

const blocked = new BlockList();
for (const [network, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32],
  ['64:ff9b::', 96], ['2002::', 16]] as const) blocked.addSubnet(network, prefix, 'ipv6');

/** True for addresses the backend must never call (internal network, this machine, link-local...). */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (!family) return true;
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) return isBlockedAddress(mapped[1]);
    return blocked.check(address, 'ipv6');
  }
  return blocked.check(address, 'ipv4');
}

export class PushEndpointError extends Error {}

export interface CheckedEndpoint {
  url: URL;
  /** Resolved address the request must connect to (DNS pinned: no second lookup). */
  address: string;
  family: 4 | 6;
}

export type Resolver = (host: string) => Promise<{ address: string; family: number }[]>;
const systemResolver: Resolver = host => dnsLookup(host, { all: true, verbatim: true });

function knownPushHost(host: string) {
  return PUSH_HOSTS.some(rule => rule.exact ? host === rule.exact : host.endsWith(rule.suffix!) && host.length > rule.suffix!.length);
}

/** Fake push service of the e2e tests: only when AIOT_E2E=1, only this machine. */
function e2eHost(url: URL, env: NodeJS.ProcessEnv) {
  return env.AIOT_E2E === '1' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
}

/**
 * Checks a subscription endpoint and resolves it. Throws PushEndpointError with a message that
 * never repeats the endpoint (it is a capability URL; logs and answers must not carry it).
 */
export async function checkPushEndpoint(raw: unknown, options: { env?: NodeJS.ProcessEnv; resolve?: Resolver } = {}): Promise<CheckedEndpoint> {
  const env = options.env ?? process.env;
  if (typeof raw !== 'string' || !raw || raw.length > MAX_ENDPOINT) throw new PushEndpointError('Địa chỉ đăng ký Push không hợp lệ.');
  let url: URL;
  try { url = new URL(raw); } catch { throw new PushEndpointError('Địa chỉ đăng ký Push không hợp lệ.'); }
  if (url.username || url.password) throw new PushEndpointError('Địa chỉ đăng ký Push không được chứa tài khoản.');
  const host = url.hostname.toLowerCase();
  if (e2eHost(url, env)) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new PushEndpointError('Dịch vụ push phải dùng HTTPS.');
    return { url, address: host === '[::1]' ? '::1' : '127.0.0.1', family: host === '[::1]' ? 6 : 4 };
  }
  if (url.protocol !== 'https:') throw new PushEndpointError('Dịch vụ push phải dùng HTTPS.');
  if (url.port && url.port !== '443') throw new PushEndpointError('Dịch vụ push phải dùng cổng 443.');
  if (isIP(host.replace(/^\[|\]$/g, '')) || !knownPushHost(host)) throw new PushEndpointError('Dịch vụ push này không được hỗ trợ.');
  let addresses: { address: string; family: number }[];
  try { addresses = await (options.resolve ?? systemResolver)(host); } catch { throw new PushEndpointError('Không phân giải được dịch vụ push.'); }
  if (!addresses.length) throw new PushEndpointError('Không phân giải được dịch vụ push.');
  // One bad answer is enough to refuse: DNS rebinding could pick it on the next lookup.
  if (addresses.some(entry => isBlockedAddress(entry.address))) throw new PushEndpointError('Dịch vụ push trỏ tới địa chỉ nội bộ.');
  const first = addresses[0];
  return { url, address: first.address, family: first.family === 6 ? 6 : 4 };
}
