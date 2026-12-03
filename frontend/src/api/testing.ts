import type { SessionApi, SessionState } from './session';
import type { SocketLike } from './live';
import type { AuthUser } from './types';

/** Helpers shared by unit tests only. */

export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

export const OWNER: AuthUser = { id: 'u1', username: 'chu', displayName: 'Chủ nhà', role: 'owner', expiresAt: null };

/** A session stub with a fixed token; `refresh` is a spy the test can program. */
export function fakeSession(options: { signedIn?: boolean; refresh?: () => Promise<string | null> } = {}) {
  const listeners = new Set<() => void>();
  let state: SessionState = { user: options.signedIn ? OWNER : null, version: 1 };
  const api: SessionApi & { set(user: AuthUser | null): void; bump(): void } = {
    getState: () => state,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    login: async () => OWNER,
    logout: async () => {},
    getAccessToken: async () => (state.user ? 'token-1' : null),
    refresh: options.refresh ?? (async () => 'token-2'),
    set(user) { state = { user, version: state.version + 1 }; for (const l of [...listeners]) l(); },
    bump() { state = { ...state, version: state.version + 1 }; for (const l of [...listeners]) l(); },
  };
  return api;
}

export class FakeSocket implements SocketLike {
  static all: FakeSocket[] = [];
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;
  sent: unknown[] = [];
  closed = false;
  constructor(readonly url: string) { FakeSocket.all.push(this); }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() { this.closed = true; }
  // test controls
  open() { this.onopen?.({}); }
  receive(message: unknown) { this.onmessage?.({ data: JSON.stringify(message) }); }
  drop(code = 1006) { this.onclose?.({ code }); }
}
