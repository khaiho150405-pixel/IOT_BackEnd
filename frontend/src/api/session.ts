import type { AuthUser } from './types';
import { ApiError, mapError } from './errors';

/**
 * Temporary session: the existing API tokens, kept in memory only (a page reload means signing
 * in again). BM replaces the inside with the refresh cookie; the surface below stays the same.
 */
export interface SessionState {
  user: AuthUser | null;
  /** Bumps on every token change so listeners can resend credentials (live socket). */
  version: number;
}

export interface SessionApi {
  getState(): SessionState;
  subscribe(listener: () => void): () => void;
  login(username: string, password: string): Promise<AuthUser>;
  logout(): Promise<void>;
  /** A valid access token, refreshing first when it is about to expire; null for guests. */
  getAccessToken(): Promise<string | null>;
  /** Forces one refresh. Concurrent callers share the same request. */
  refresh(): Promise<string | null>;
}

interface Tokens { accessToken: string; refreshToken: string; expiresIn: number; user: AuthUser }

const EARLY_REFRESH_MS = 20_000;

export function createSession(fetchImpl: typeof fetch = (...args) => fetch(...args)): SessionApi {
  let tokens: Tokens | null = null;
  let expiresAt = 0;
  let state: SessionState = { user: null, version: 0 };
  let inFlight: Promise<string | null> | null = null;
  const listeners = new Set<() => void>();

  const publish = (user: AuthUser | null) => {
    state = { user, version: state.version + 1 };
    for (const listener of [...listeners]) listener();
  };

  const post = async (path: string, body: unknown): Promise<unknown> => {
    let response: Response;
    try {
      response = await fetchImpl(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
      });
    } catch {
      throw new ApiError('NETWORK', 'Network error');
    }
    const payload: unknown = await response.json().catch(() => ({}));
    if (!response.ok) throw mapError(response.status, payload);
    return payload;
  };

  const adopt = (next: Tokens) => {
    tokens = next;
    expiresAt = Date.now() + next.expiresIn * 1000;
    publish(next.user);
  };

  const runRefresh = async (): Promise<string | null> => {
    const current = tokens;
    if (!current) return null;
    try {
      adopt((await post('/api/auth/refresh', { refreshToken: current.refreshToken })) as Tokens);
      return tokens?.accessToken ?? null;
    } catch (error) {
      // A rejected refresh token ends the session; a network failure keeps it for the next try.
      if (error instanceof ApiError && error.code === 'UNAUTHENTICATED') {
        tokens = null;
        publish(null);
        return null;
      }
      throw error;
    }
  };

  const refresh = () => {
    inFlight ??= runRefresh().finally(() => { inFlight = null; });
    return inFlight;
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async login(username, password) {
      adopt((await post('/api/auth/login', { username, password })) as Tokens);
      return state.user as AuthUser;
    },
    async logout() {
      const current = tokens;
      tokens = null;
      publish(null);
      if (current) {
        try { await post('/api/auth/logout', { refreshToken: current.refreshToken }); } catch { /* the token expires on its own */ }
      }
    },
    async getAccessToken() {
      if (!tokens) return null;
      // A network failure during refresh keeps the old token: it may still be valid.
      const stale = () => tokens?.accessToken ?? null;
      if (inFlight) return inFlight.catch(stale);
      if (expiresAt - Date.now() < EARLY_REFRESH_MS) return refresh().catch(stale);
      return tokens.accessToken;
    },
    refresh,
  };
}
