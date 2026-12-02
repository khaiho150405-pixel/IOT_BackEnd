import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveClient } from './live';
import type { Http } from './http';
import { ApiError } from './errors';
import { FakeSocket, fakeSession } from './testing';
import type { DeviceView, LiveEvent } from './types';

const device = (patch: Partial<DeviceView> = {}): DeviceView => ({
  id: 'd1', name: 'Phòng', connected: true, ledEnabled: false, sensor: null, alerts: [], canControl: false, canChat: false, ...patch,
});
const event = (id: string): LiveEvent => ({ type: 'schedule.ran', eventId: id, deviceId: 'd1', at: '2026-12-02T10:00:00Z' });

type GetImpl = (path: string) => Promise<unknown>;

function setup(options: { signedIn?: boolean; get?: GetImpl; refresh?: () => Promise<string | null> } = {}) {
  FakeSocket.all = [];
  const session = fakeSession({ signedIn: options.signedIn, refresh: options.refresh });
  const get = vi.fn<GetImpl>(options.get ?? (async () => ({ devices: [] })));
  const http = { get } as unknown as Http;
  const live = new LiveClient({
    session, http, createSocket: url => new FakeSocket(url), location: { protocol: 'https:', host: 'aiot.test' },
  });
  const socket = () => FakeSocket.all.at(-1) as FakeSocket;
  return { live, session, get, socket };
}

const connect = async (ctx: ReturnType<typeof setup>) => {
  ctx.live.start();
  await vi.advanceTimersByTimeAsync(0);
  ctx.socket().open();
  await vi.advanceTimersByTimeAsync(0);
  ctx.socket().receive({ type: 'ready', user: null });
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0.5); // jitter factor exactly 1
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('connecting', () => {
  it('uses wss on https and identifies a guest with {type:"guest"}', async () => {
    const ctx = setup();
    await connect(ctx);
    expect(ctx.socket().url).toBe('wss://aiot.test/api/live');
    expect(ctx.socket().sent).toEqual([{ type: 'guest' }]);
    expect(ctx.live.getState().server).toBe('online');
  });

  it('identifies a signed-in user with the access token in the first message', async () => {
    const ctx = setup({ signedIn: true });
    await connect(ctx);
    expect(ctx.socket().sent).toEqual([{ type: 'auth', token: 'token-1' }]);
  });

  it('shows pushed devices and stops the HTTP fallback once live is ready', async () => {
    const ctx = setup();
    await connect(ctx);
    ctx.socket().receive({ type: 'devices', devices: [device({ name: 'Live' })] });
    expect(ctx.live.getState()).toMatchObject({ source: 'live', server: 'online' });
    expect(ctx.live.getState().devices?.[0]?.name).toBe('Live');
    const before = ctx.get.mock.calls.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ctx.get.mock.calls.length).toBe(before);
  });
});

describe('newer data wins', () => {
  it('drops an HTTP snapshot that arrives after fresher live data', async () => {
    let release: (value: unknown) => void = () => {};
    const ctx = setup({ get: () => new Promise(resolve => { release = resolve; }) });
    ctx.live.start();
    await vi.advanceTimersByTimeAsync(0);
    ctx.socket().open();
    ctx.socket().receive({ type: 'ready' });
    ctx.socket().receive({ type: 'devices', devices: [device({ name: 'Mới (live)' })] });
    release({ devices: [device({ name: 'Cũ (http)' })] });
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.live.getState().devices?.[0]?.name).toBe('Mới (live)');
    expect(ctx.live.getState().source).toBe('live');
  });

  it('applies an HTTP snapshot when no live data has arrived since the request began', async () => {
    const ctx = setup({ get: async () => ({ devices: [device({ name: 'Từ HTTP' })] }) });
    ctx.live.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.live.getState()).toMatchObject({ source: 'http' });
    expect(ctx.live.getState().devices?.[0]?.name).toBe('Từ HTTP');
  });
});

describe('reconnecting and HTTP fallback', () => {
  it('spaces reconnect attempts out: 1 s, then 2 s, then 4 s', async () => {
    const ctx = setup();
    ctx.live.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeSocket.all).toHaveLength(1);
    ctx.socket().drop();
    await vi.advanceTimersByTimeAsync(999);
    expect(FakeSocket.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.all).toHaveLength(2);
    ctx.socket().drop();
    await vi.advanceTimersByTimeAsync(1999);
    expect(FakeSocket.all).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.all).toHaveLength(3);
    ctx.socket().drop();
    await vi.advanceTimersByTimeAsync(3999);
    expect(FakeSocket.all).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSocket.all).toHaveLength(4);
  });

  it('reads HTTP every 5 seconds while the socket is down and reports reconnecting', async () => {
    const ctx = setup({ get: async () => ({ devices: [device()] }) });
    ctx.live.start();
    await vi.advanceTimersByTimeAsync(0);
    const afterFirst = ctx.get.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(ctx.get.mock.calls.length).toBe(afterFirst + 1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(ctx.get.mock.calls.length).toBe(afterFirst + 2);
    expect(ctx.live.getState().server).toBe('reconnecting');
    expect(ctx.get.mock.calls[0]?.[0]).toBe('/api/public/devices');
  });

  it('goes offline when both the socket and HTTP fail, and recovers to online', async () => {
    let up = false;
    const ctx = setup({ get: async () => { if (!up) throw new ApiError('NETWORK', 'x'); return { devices: [] }; } });
    ctx.live.start();
    await vi.advanceTimersByTimeAsync(0);
    ctx.socket().drop();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.live.getState().server).toBe('offline');
    up = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(ctx.live.getState().server).toBe('reconnecting');
    ctx.socket().open();
    ctx.socket().receive({ type: 'ready' });
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.live.getState().server).toBe('online');
  });

  it('uses the owner endpoint for HTTP when signed in', async () => {
    const ctx = setup({ signedIn: true });
    ctx.live.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.get.mock.calls[0]?.[0]).toBe('/api/devices');
  });
});

describe('events and the cursor', () => {
  it('delivers events once, in order, and ignores duplicates', async () => {
    const ctx = setup({ signedIn: true });
    const seen: string[] = [];
    ctx.live.onEvent(e => seen.push(e.eventId));
    await connect(ctx);
    ctx.socket().receive({ type: 'event', event: event('e1') });
    ctx.socket().receive({ type: 'event', event: event('e2') });
    ctx.socket().receive({ type: 'event', event: event('e2') });
    expect(seen).toEqual(['e1', 'e2']);
  });

  it('catches up with events missed while disconnected, using the last event id', async () => {
    const ctx = setup({
      signedIn: true,
      get: async path => (path.includes('after=') ? { events: [event('e2'), event('e3'), event('e4')] } : { devices: [] }),
    });
    const seen: string[] = [];
    ctx.live.onEvent(e => seen.push(e.eventId));
    await connect(ctx);
    ctx.socket().receive({ type: 'event', event: event('e1') });
    ctx.socket().receive({ type: 'event', event: event('e2') });
    ctx.socket().drop();
    await vi.advanceTimersByTimeAsync(1000);
    ctx.socket().open();
    await vi.advanceTimersByTimeAsync(0);
    ctx.socket().receive({ type: 'ready' });
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.get).toHaveBeenCalledWith('/api/live/events?after=e2');
    expect(seen).toEqual(['e1', 'e2', 'e3', 'e4']);
  });

  it('reloads the snapshot and tells screens to reload when the cursor is too old', async () => {
    const ctx = setup({
      signedIn: true,
      get: async path => (path.startsWith('/api/live/events') ? { reset: true, events: [], cursor: 'e9' } : { devices: [device({ name: 'Sau reset' })] }),
    });
    const onReset = vi.fn();
    ctx.live.onReset(onReset);
    await connect(ctx);
    ctx.socket().receive({ type: 'event', event: event('e1') });
    ctx.socket().drop();
    await vi.advanceTimersByTimeAsync(1000);
    ctx.socket().open();
    await vi.advanceTimersByTimeAsync(0);
    ctx.socket().receive({ type: 'ready' });
    await vi.advanceTimersByTimeAsync(0);
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(ctx.live.getState().devices?.[0]?.name).toBe('Sau reset');
  });

  it('learns the starting cursor from the server on the first connection, then catches up from it', async () => {
    const ctx = setup({
      signedIn: true,
      get: async path => (path === '/api/live/events' ? { reset: true, events: [], cursor: 'b-5' } : path.startsWith('/api/live/events') ? { reset: false, events: [event('b-6')], cursor: 'b-6' } : { devices: [] }),
    });
    const onReset = vi.fn();
    const seen: string[] = [];
    ctx.live.onReset(onReset);
    ctx.live.onEvent(e => seen.push(e.eventId));
    await connect(ctx);
    expect(onReset).not.toHaveBeenCalled(); // a fresh client has nothing to reload
    ctx.socket().drop();
    await vi.advanceTimersByTimeAsync(1000);
    ctx.socket().open();
    await vi.advanceTimersByTimeAsync(0);
    ctx.socket().receive({ type: 'ready' });
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.get).toHaveBeenCalledWith('/api/live/events?after=b-5');
    expect(seen).toEqual(['b-6']);
  });

  it('does not ask for events as a guest', async () => {
    const ctx = setup();
    await connect(ctx);
    expect(ctx.get.mock.calls.some(call => String(call[0]).startsWith('/api/live/events'))).toBe(false);
  });
});

describe('credentials', () => {
  it('sends credentials again after each refresh', async () => {
    const ctx = setup({ signedIn: true });
    await connect(ctx);
    ctx.session.bump();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.socket().sent).toHaveLength(2);
    expect(ctx.socket().sent[1]).toMatchObject({ type: 'auth' });
  });

  it('refreshes and identifies again when the server asks for authentication', async () => {
    const refresh = vi.fn(async () => 'fresh');
    const ctx = setup({ signedIn: true, refresh });
    await connect(ctx);
    ctx.socket().receive({ type: 'auth_required' });
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(ctx.socket().sent).toHaveLength(2);
  });

  it('drops private data and reconnects as a guest after logout', async () => {
    const ctx = setup({ signedIn: true });
    await connect(ctx);
    ctx.socket().receive({ type: 'devices', devices: [device({ name: 'Riêng tư', rssiDbm: -50 })] });
    const first = ctx.socket();
    ctx.session.set(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(first.closed).toBe(true);
    expect(JSON.stringify(ctx.live.getState().devices)).not.toContain('Riêng tư');
    expect(ctx.get.mock.calls.at(-1)?.[0]).toBe('/api/public/devices');
    expect(FakeSocket.all).toHaveLength(2);
    ctx.socket().open();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.socket().sent).toEqual([{ type: 'guest' }]);
  });
});
