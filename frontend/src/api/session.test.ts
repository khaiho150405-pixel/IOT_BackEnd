import { describe, expect, it, vi } from 'vitest';
import { createSession } from './session';
import { OWNER, jsonResponse } from './testing';

const tokens = (n: number, expiresIn = 900) => ({ accessToken: `a${n}`, refreshToken: `r${n}`, expiresIn, user: OWNER });

describe('session', () => {
  it('keeps tokens in memory and signs in', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, tokens(1)));
    const session = createSession(fetchImpl as never);
    expect(session.getState().user).toBeNull();
    await session.login('chu', 'pw');
    expect(session.getState().user?.username).toBe('chu');
    expect(await session.getAccessToken()).toBe('a1');
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it('runs one refresh for many concurrent callers', async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith('/login')) return jsonResponse(200, tokens(1));
      calls++;
      await new Promise(resolve => setTimeout(resolve, 10));
      return jsonResponse(200, tokens(2));
    });
    const session = createSession(fetchImpl as never);
    await session.login('chu', 'pw');
    const results = await Promise.all([session.refresh(), session.refresh(), session.refresh(), session.getAccessToken()]);
    expect(calls).toBe(1);
    expect(results.slice(0, 3)).toEqual(['a2', 'a2', 'a2']);
    // The refresh token rotated: the next refresh sends the new one.
    await session.refresh();
    const sent = (fetchImpl.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body;
    expect(JSON.parse(sent as string)).toEqual({ refreshToken: 'r2' });
  });

  it('refreshes ahead of expiry when the token is about to run out', async () => {
    const fetchImpl = vi.fn(async (url: string) => jsonResponse(200, url.endsWith('/login') ? tokens(1, 10) : tokens(2)));
    const session = createSession(fetchImpl as never);
    await session.login('chu', 'pw');
    expect(await session.getAccessToken()).toBe('a2');
  });

  it('ends the session when the refresh token is rejected', async () => {
    const fetchImpl = vi.fn(async (url: string) => (url.endsWith('/login') ? jsonResponse(200, tokens(1)) : jsonResponse(401, { message: 'x' })));
    const session = createSession(fetchImpl as never);
    await session.login('chu', 'pw');
    expect(await session.refresh()).toBeNull();
    expect(session.getState().user).toBeNull();
  });

  it('keeps the session when refresh fails only because the network is down', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith('/login')) return jsonResponse(200, tokens(1, 5));
      throw new TypeError('network');
    });
    const session = createSession(fetchImpl as never);
    await session.login('chu', 'pw');
    expect(await session.getAccessToken()).toBe('a1'); // stale but kept
    expect(session.getState().user).not.toBeNull();
  });

  it('logout clears the user at once and tells the server', async () => {
    const fetchImpl = vi.fn(async (url: string) => jsonResponse(200, url.endsWith('/login') ? tokens(1) : { ok: true }));
    const session = createSession(fetchImpl as never);
    await session.login('chu', 'pw');
    const versions: number[] = [];
    session.subscribe(() => versions.push(session.getState().version));
    await session.logout();
    expect(session.getState().user).toBeNull();
    expect(await session.getAccessToken()).toBeNull();
    expect((fetchImpl.mock.calls.at(-1) as unknown as [string])[0]).toBe('/api/auth/logout');
    expect(versions.length).toBe(1);
  });

  it('surfaces the server message and code on a bad login', async () => {
    const session = createSession((async () => jsonResponse(429, { message: 'Thử lại sau 5 phút.' })) as never);
    await expect(session.login('chu', 'x')).rejects.toMatchObject({ code: 'RATE_LIMITED', message: 'Thử lại sau 5 phút.' });
  });
});
