import { SetMetadata } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { isProxiedHttps } from '../../auth/auth.guard';

/**
 * Origin/CSRF rules (docs/web/SECURITY.md):
 * - endpoints that use the refresh cookie (/api/auth/web/*) need an Origin equal to the origin
 *   this request was served on (LAN https://aiot.local:3443, localhost, or the tunnel host);
 * - the browser WebSocket /api/live refuses a foreign Origin. A client without Origin is not a
 *   browser (browsers always send it on WebSocket), so it cannot be used for cross-site attacks;
 * - WEB_ALLOWED_ORIGINS (comma separated) adds origins such as the Vite dev server.
 * The ESP32 channel /aiot keeps its device token and is not checked here.
 */
export const PUBLIC_ROUTE = 'aiot:public';

/** Declares a route public on purpose (no @Require). The route inventory test reads this mark. */
export const Public = () => SetMetadata(PUBLIC_ROUTE, true);

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers?.[name];
  return Array.isArray(value) ? value[0] : value;
}

/** The origin the browser used for this request: scheme (TLS here or at a trusted local proxy) + Host. */
export function servedOrigin(req: IncomingMessage): string | undefined {
  const host = header(req, 'host');
  if (!host || !/^[a-z0-9.\-[\]:]+$/i.test(host)) return undefined;
  const secure = !!(req.socket as any)?.encrypted || isProxiedHttps(req);
  return `${secure ? 'https' : 'http'}://${host.toLowerCase()}`;
}

function extraOrigins(): string[] {
  return String(process.env.WEB_ALLOWED_ORIGINS || '').split(',').map(o => o.trim().toLowerCase().replace(/\/$/, '')).filter(Boolean);
}

function originMatches(req: IncomingMessage, origin: string): boolean {
  const normalized = origin.trim().toLowerCase().replace(/\/$/, '');
  return normalized === servedOrigin(req) || extraOrigins().includes(normalized);
}

/** Cookie endpoints: Origin must be present and be this site; a cross-site fetch is refused. */
export function isAllowedOrigin(req: IncomingMessage): boolean {
  const origin = header(req, 'origin');
  if (!origin || origin === 'null') return false;
  const site = header(req, 'sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none' && !extraOrigins().length) return false;
  return originMatches(req, origin);
}

/** Browser WebSocket /api/live: a foreign Origin is refused (403 at the upgrade). */
export function isAllowedWsOrigin(req: IncomingMessage): boolean {
  const origin = header(req, 'origin');
  if (origin === undefined) return true;
  return origin !== 'null' && originMatches(req, origin);
}

/** Keys a visitor may receive per device (REST /api/public/devices and the guest live view). */
export const PUBLIC_DEVICE_KEYS = ['id', 'name', 'connected', 'ledEnabled', 'sensor', 'alerts', 'canControl', 'canChat'] as const;
export const PUBLIC_SENSOR_KEYS = ['temperature', 'humidity', 'receivedAt', 'stale'] as const;
export const PUBLIC_ALERT_KEYS = ['kind', 'value', 'threshold', 'since', 'message'] as const;

function pick(value: any, keys: readonly string[]) {
  if (!value || typeof value !== 'object') return value ?? null;
  return Object.fromEntries(keys.filter(key => key in value).map(key => [key, value[key]]));
}

/** The public view reduced to the allowed keys, whatever the device service adds later. */
export function publicView(devices: unknown[]): unknown[] {
  return devices.map((device: any) => {
    const view: any = pick(device, PUBLIC_DEVICE_KEYS);
    if ('sensor' in view) view.sensor = view.sensor ? pick(view.sensor, PUBLIC_SENSOR_KEYS) : null;
    if ('alerts' in view) view.alerts = Array.isArray(view.alerts) ? view.alerts.map((a: unknown) => pick(a, PUBLIC_ALERT_KEYS)) : [];
    return view;
  });
}
