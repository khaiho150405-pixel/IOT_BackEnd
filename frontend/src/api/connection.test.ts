import { describe, expect, it } from 'vitest';
import { DEVICE_FRESH_MS, deriveConnection } from './connection';
import type { LiveState } from './live';
import type { DeviceView } from './types';

const device = (connected: boolean): DeviceView => ({
  id: 'd', name: 'P', connected, sensor: { temperature: 25, humidity: 60, receivedAt: '2026-12-02T10:00:00Z', stale: false },
  alerts: [], canControl: false, canChat: false,
});
const live = (patch: Partial<LiveState>): LiveState => ({ server: 'online', devices: [device(true)], devicesAt: 1000, source: 'live', ...patch });

describe('deriveConnection', () => {
  it('keeps the two states separate: server online, board offline', () => {
    const result = deriveConnection(live({ devices: [device(false)] }), 1000);
    expect(result.server).toBe('online');
    expect(result.device.state).toBe('offline');
  });

  it('reports the board online with its last sample time', () => {
    expect(deriveConnection(live({}), 2000).device).toEqual({ state: 'online', lastSampleAt: '2026-12-02T10:00:00Z' });
  });

  it('says unknown, not offline, when the server cannot be reached', () => {
    const result = deriveConnection(live({ server: 'offline' }), 2000);
    expect(result.server).toBe('offline');
    expect(result.device.state).toBe('unknown');
    expect(result.device.lastSampleAt).toBe('2026-12-02T10:00:00Z');
  });

  it('says unknown when the snapshot is too old or missing', () => {
    expect(deriveConnection(live({}), 1000 + DEVICE_FRESH_MS + 1).device.state).toBe('unknown');
    expect(deriveConnection(live({ devices: null, devicesAt: null }), 1000).device).toEqual({ state: 'unknown', lastSampleAt: null });
  });

  it('keeps a board known when fresh data still comes by HTTP while the socket reconnects', () => {
    expect(deriveConnection(live({ server: 'reconnecting', source: 'http' }), 3000).device.state).toBe('online');
  });
});
