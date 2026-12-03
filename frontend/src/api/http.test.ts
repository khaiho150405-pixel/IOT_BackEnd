import { describe, expect, it, vi } from 'vitest';
import { createHttp } from './http';
import type { CommandState } from './http';
import { fakeSession, jsonResponse } from './testing';

const setup = (fetchImpl: typeof fetch, extra: { signedIn?: boolean; refresh?: () => Promise<string | null>; canSend?: () => boolean } = {}) => {
  const session = fakeSession({ signedIn: extra.signedIn ?? true, refresh: extra.refresh });
  let n = 0;
  const http = createHttp({ session, fetch: fetchImpl, uuid: () => `key-${++n}`, canSend: extra.canSend ?? (() => true) });
  return { http, session };
};

describe('command lifecycle', () => {
  it('goes sending → confirmed and sends an Idempotency-Key', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { ok: true }));
    const { http } = setup(fetchImpl as never);
    const states: CommandState[] = [];
    const result = await http.command({ path: '/api/devices/d/led', body: { enabled: true } }, s => states.push(s));
    expect(states).toEqual(['sending', 'confirmed']);
    expect(result).toMatchObject({ state: 'confirmed', key: 'key-1', data: { ok: true } });
    const headers = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers['Idempotency-Key']).toBe('key-1');
    expect(headers.Authorization).toBe('Bearer token-1');
  });

  it('turns a coded server error into failed with the stable code', async () => {
    const { http } = setup((async () => jsonResponse(409, { code: 'DEVICE_BUSY', message: 'bận' })) as never);
    const result = await http.command({ path: '/x' });
    expect(result.state).toBe('failed');
    expect(result.error?.code).toBe('DEVICE_BUSY');
  });

  it('reports not-sent without touching the network when the browser cannot send', async () => {
    const fetchImpl = vi.fn();
    const { http } = setup(fetchImpl as never, { canSend: () => false });
    const states: CommandState[] = [];
    const result = await http.command({ path: '/x' }, s => states.push(s));
    expect(result.state).toBe('not-sent');
    expect(states).toEqual(['sending', 'not-sent']);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports unconfirmed when the reply is lost, and never sends the command again', async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError('network'); });
    const { http } = setup(fetchImpl as never);
    const states: CommandState[] = [];
    const result = await http.command({ path: '/x' }, s => states.push(s));
    expect(result.state).toBe('unconfirmed');
    expect(states).toEqual(['sending', 'unconfirmed']);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('looks the state up after a lost reply and upgrades to confirmed when it matches', async () => {
    const reconcile = vi.fn(async () => true);
    const { http } = setup((async () => { throw new TypeError('network'); }) as never);
    const states: CommandState[] = [];
    const result = await http.command({ path: '/x', reconcile }, s => states.push(s));
    expect(result.state).toBe('confirmed');
    expect(states).toEqual(['sending', 'unconfirmed', 'confirmed']);
    expect(reconcile).toHaveBeenCalledTimes(1);
  });

  it('stays unconfirmed when the lookup says the effect is not there or fails', async () => {
    const lost = (async () => { throw new TypeError('network'); }) as never;
    expect((await setup(lost).http.command({ path: '/x', reconcile: async () => false })).state).toBe('unconfirmed');
    expect((await setup(lost).http.command({ path: '/x', reconcile: async () => { throw new Error('x'); } })).state).toBe('unconfirmed');
  });

  it('treats ACK_TIMEOUT as unconfirmed, not failed', async () => {
    const { http } = setup((async () => jsonResponse(504, { code: 'ACK_TIMEOUT' })) as never);
    const result = await http.command({ path: '/x' });
    expect(result.state).toBe('unconfirmed');
    expect(result.error?.code).toBe('ACK_TIMEOUT');
  });

  it('retries once after a 401 with a fresh token and the same key (the first try ran nothing)', async () => {
    const seen: Array<Record<string, string>> = [];
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      seen.push(init.headers as Record<string, string>);
      return seen.length === 1 ? jsonResponse(401, { message: 'hết hạn' }) : jsonResponse(200, { ok: 1 });
    });
    const { http } = setup(fetchImpl as never);
    const result = await http.command({ path: '/x' });
    expect(result.state).toBe('confirmed');
    expect(seen.map(h => h.Authorization)).toEqual(['Bearer token-1', 'Bearer token-2']);
    expect(seen[0]?.['Idempotency-Key']).toBe(seen[1]?.['Idempotency-Key']);
  });

  it('fails with UNAUTHENTICATED when the refresh cannot renew the session', async () => {
    const { http } = setup((async () => jsonResponse(401, {})) as never, { refresh: async () => null });
    const result = await http.command({ path: '/x' });
    expect(result.state).toBe('failed');
    expect(result.error?.code).toBe('UNAUTHENTICATED');
  });
});

describe('requests', () => {
  it('sends guest requests without credentials', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { devices: [] }));
    const { http } = setup(fetchImpl as never, { signedIn: false });
    await http.get('/api/public/devices');
    const headers = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it('maps a failed GET to ApiError', async () => {
    const { http } = setup((async () => jsonResponse(403, { message: 'no' })) as never);
    await expect(http.get('/api/x')).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('maps a network failure to NETWORK', async () => {
    const { http } = setup((async () => { throw new TypeError('x'); }) as never);
    await expect(http.get('/api/x')).rejects.toMatchObject({ code: 'NETWORK' });
  });
});
