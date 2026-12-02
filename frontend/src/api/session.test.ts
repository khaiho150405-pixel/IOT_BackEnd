import { describe, expect, it, vi } from 'vitest';
import { createSession } from './session';
import { OWNER, jsonResponse } from './testing';

const tokens = (n: number, expiresIn = 900) => ({ accessToken: `a${n}`, expiresIn, user: OWNER });
const url = (call: unknown) => (call as [string])[0];

describe('session (refresh cookie)', () => {
  it('signs in through /api/auth/web/login and keeps only the access token, in memory', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, tokens(1)));
    const session = createSession(fetchImpl as never, { restore: false });
    expect(session.getState().user).toBeNull();
    await session.login('chu', 'pw');
    expect(url(fetchImpl.mock.calls[0])).toBe('/api/auth/web/login');
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.credentials).toBe('same-origin');
    expect(session.getState().user?.username).toBe('chu');
    expect(await session.getAccessToken()).toBe('a1');
    expect(localStorage.length + sessionStorage.length).toBe(0);
    expect(document.cookie).toBe('');
  });

  it('restores the sign-in from the cookie on start (page reload) and waits for it', async () => {
    const fetchImpl = vi.fn(async () => { await new Promise(resolve => setTimeout(resolve, 10)); return jsonResponse(200, tokens(7)); });
    const session = createSession(fetchImpl as never);
    expect(session.getState().restoring).toBe(true);
    expect(await session.getAccessToken()).toBe('a7');
    expect(url(fetchImpl.mock.calls[0])).toBe('/api/auth/web/refresh');
    expect(session.getState()).toMatchObject({ user: OWNER, restoring: false });
  });

  it('starts signed out when there is no cookie', async () => {
    const session = createSession((async () => jsonResponse(401, { code: 'UNAUTHENTICATED', message: 'Chưa đăng nhập.' })) as never);
    expect(await session.getAccessToken()).toBeNull();
    expect(session.getState()).toMatchObject({ user: null, restoring: false });
  });

  it('runs one refresh for many concurrent callers', async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async (path: string) => {
      if (path.endsWith('/login')) return jsonResponse(200, tokens(1));
      calls++;
      await new Promise(resolve => setTimeout(resolve, 10));
      return jsonResponse(200, tokens(2));
    });
    const session = createSession(fetchImpl as never, { restore: false });
    await session.login('chu', 'pw');
    const results = await Promise.all([session.refresh(), session.refresh(), session.refresh(), session.getAccessToken()]);
    expect(calls).toBe(1);
    expect(results).toEqual(['a2', 'a2', 'a2', 'a2']);
    // The cookie carries the refresh token: nothing secret is in the request body.
    const sent = (fetchImpl.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body;
    expect(JSON.parse(sent as string)).toEqual({});
  });

  it('refreshes ahead of expiry when the token is about to run out', async () => {
    const fetchImpl = vi.fn(async (path: string) => jsonResponse(200, path.endsWith('/login') ? tokens(1, 10) : tokens(2)));
    const session = createSession(fetchImpl as never, { restore: false });
    await session.login('chu', 'pw');
    expect(await session.getAccessToken()).toBe('a2');
  });

  it('ends the session when the cookie is rejected', async () => {
    const fetchImpl = vi.fn(async (path: string) => (path.endsWith('/login') ? jsonResponse(200, tokens(1)) : jsonResponse(401, { code: 'UNAUTHENTICATED', message: 'x' })));
    const session = createSession(fetchImpl as never, { restore: false });
    await session.login('chu', 'pw');
    expect(await session.refresh()).toBeNull();
    expect(session.getState().user).toBeNull();
  });

  it('keeps the session when refresh fails only because the network is down', async () => {
    const fetchImpl = vi.fn(async (path: string) => {
      if (path.endsWith('/login')) return jsonResponse(200, tokens(1, 5));
      throw new TypeError('network');
    });
    const session = createSession(fetchImpl as never, { restore: false });
    await session.login('chu', 'pw');
    expect(await session.getAccessToken()).toBe('a1'); // stale but kept
    expect(session.getState().user).not.toBeNull();
  });

  it('logout clears the user at once and tells the server', async () => {
    const fetchImpl = vi.fn(async (path: string) => jsonResponse(200, path.endsWith('/login') ? tokens(1) : { ok: true }));
    const session = createSession(fetchImpl as never, { restore: false });
    await session.login('chu', 'pw');
    const versions: number[] = [];
    session.subscribe(() => versions.push(session.getState().version));
    await session.logout();
    expect(session.getState().user).toBeNull();
    expect(await session.getAccessToken()).toBeNull();
    expect(url(fetchImpl.mock.calls.at(-1))).toBe('/api/auth/web/logout');
    expect(versions.length).toBe(1);
  });

  it('surfaces the server message and code on a bad login', async () => {
    const session = createSession((async () => jsonResponse(429, { message: 'Thử lại sau 5 phút.' })) as never, { restore: false });
    await expect(session.login('chu', 'x')).rejects.toMatchObject({ code: 'RATE_LIMITED', message: 'Thử lại sau 5 phút.' });
  });
});
