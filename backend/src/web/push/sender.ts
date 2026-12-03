import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { LookupFunction } from 'node:net';
import type { CheckedEndpoint } from './endpoint';

export interface PushRequest {
  method: string;
  headers: Record<string, string | number>;
  body: Buffer | null;
}

/** Answer of the push service: status only (the body may echo the endpoint, it is never kept). */
export interface PushAnswer { status: number }

/**
 * Sends one encrypted push message to an endpoint already checked by checkPushEndpoint():
 * connects to the address that was checked (no second DNS lookup), never follows a redirect
 * (a 3xx is returned as is and counts as a failure), gives up after `timeoutMs`.
 */
export function sendPushRequest(target: CheckedEndpoint, message: PushRequest, timeoutMs = 10_000): Promise<PushAnswer> {
  const pinned: LookupFunction = (_host, options, callback) => {
    const done = callback as (...args: unknown[]) => void;
    if ((options as { all?: boolean }).all) done(null, [{ address: target.address, family: target.family }]);
    else done(null, target.address, target.family);
  };
  const send = target.url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = send(target.url, { method: message.method, headers: message.headers, lookup: pinned, timeout: timeoutMs }, res => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode ?? 0 }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('push service timed out')));
    req.on('error', error => reject(new Error(`push service unreachable (${(error as NodeJS.ErrnoException).code ?? 'error'})`)));
    req.end(message.body ?? undefined);
  });
}
