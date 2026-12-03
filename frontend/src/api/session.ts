import type { AuthUser } from './types';
import { ApiError, mapError } from './errors';

/**
 * Web session (BM): the refresh token lives in the HttpOnly cookie `__Secure-aiot_rt` that only
 * /api/auth/web/* receives; scripts never see it. The access token (15 min) is kept in memory
 * only. On start the session restores itself from the cookie, so a page reload keeps you signed in.
 */
export interface SessionState {
  user: AuthUser | null;
  /** Bumps on every token change so listeners can resend credentials (live socket). */
  version: number;
  /** True until the first restore from the cookie has finished (avoid showing "signed out" too early). */
  restoring?: boolean;
}

export interface SessionApi {
  getState(): SessionState;
  subscribe(listener: () => void): () => void;
  login(username: string, password: string): Promise<AuthUser>;
  logout(): Promise<void>;
  /** A valid access token, refreshing first when it is about to expire; null for guests. Waits for the restore. */
  getAccessToken(): Promise<string | null>;
  /** Forces one refresh. Concurrent callers share the same request. */
  refresh(): Promise<string | null>;
}

interface WebTokens { accessToken: string; expiresIn: number; user: AuthUser }

const EARLY_REFRESH_MS = 20_000;
const BASE = '/api/auth/web';

export function createSession(fetchImpl: typeof fetch = (...args) => fetch(...args), options: { restore?: boolean } = {}): SessionApi {
  let token: { value: string; expiresAt: number } | null = null;
  let state: SessionState = { user: null, version: 0, restoring: options.restore !== false };
  let inFlight: Promise<string | null> | null = null;
  const listeners = new Set<() => void>();

  const publish = (user: AuthUser | null) => {
    state = { user, version: state.version + 1, restoring: false };
    for (const listener of [...listeners]) listener();
  };

  const post = async (path: string, body: unknown = {}): Promise<unknown> => {
    let response: Response;
    try {
      // Same origin: the browser sends the cookie and the Origin header the server checks.
      response = await fetchImpl(`${BASE}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
        credentials: 'same-origin',
      });
    } catch {
      throw new ApiError('NETWORK', 'Network error');
    }
    const payload: unknown = await response.json().catch(() => ({}));
    if (!response.ok) throw mapError(response.status, payload);
    return payload;
  };

  const adopt = (next: WebTokens) => {
    token = { value: next.accessToken, expiresAt: Date.now() + next.expiresIn * 1000 };
    publish(next.user);
  };

  const runRefresh = async (): Promise<string | null> => {
    try {
      adopt((await post('refresh')) as WebTokens);
      return token?.value ?? null;
    } catch (error) {
      // No cookie or a rejected one ends the session; a network failure keeps it for the next try.
      if (error instanceof ApiError && (error.code === 'UNAUTHENTICATED' || error.code === 'FORBIDDEN')) {
        token = null;
        if (state.user || state.restoring) publish(null);
        return null;
      }
      if (state.restoring) { state = { ...state, restoring: false, version: state.version + 1 }; for (const l of [...listeners]) l(); }
      throw error;
    }
  };

  const refresh = () => {
    inFlight ??= runRefresh().finally(() => { inFlight = null; });
    return inFlight;
  };

  // Restore the sign-in from the cookie (page reload, reopened PWA).
  if (options.restore !== false) refresh().catch(() => { /* offline: stays signed out */ });

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async login(username, password) {
      adopt((await post('login', { username, password })) as WebTokens);
      return state.user as AuthUser;
    },
    async logout() {
      const hadSession = !!token || !!state.user;
      token = null;
      publish(null);
      if (hadSession) {
        try { await post('logout'); } catch { /* the server ends it on expiry */ }
      }
    },
    async getAccessToken() {
      if (inFlight && !token) return inFlight.catch(() => null);
      if (!token) return null;
      // A network failure during refresh keeps the old token: it may still be valid.
      const stale = () => token?.value ?? null;
      if (inFlight) return inFlight.catch(stale);
      if (token.expiresAt - Date.now() < EARLY_REFRESH_MS) return refresh().catch(stale);
      return token.value;
    },
    refresh,
  };
}
