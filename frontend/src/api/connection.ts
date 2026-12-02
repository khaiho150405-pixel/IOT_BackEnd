import type { Connection, DeviceView } from './types';
import type { LiveState } from './live';

/** Snapshots older than this say nothing reliable about the board any more. */
export const DEVICE_FRESH_MS = 15_000;

/** The device the screens focus on: the first one in the snapshot (one room per project). */
export function primaryDevice(devices: DeviceView[] | null): DeviceView | null {
  return devices?.[0] ?? null;
}

/**
 * Two separate answers (PLAN 3.2): can the browser reach the backend, and can the backend reach
 * the ESP32. When the browser cannot get fresh data, the board's state is `unknown`, not offline.
 */
export function deriveConnection(live: LiveState, now: number): Connection {
  const device = primaryDevice(live.devices);
  const lastSampleAt = device?.sensor?.receivedAt ?? null;
  const fresh = live.devicesAt !== null && now - live.devicesAt <= DEVICE_FRESH_MS;
  if (!device || !fresh || live.server === 'offline') {
    return { server: live.server, device: { state: 'unknown', lastSampleAt } };
  }
  return { server: live.server, device: { state: device.connected ? 'online' : 'offline', lastSampleAt } };
}
