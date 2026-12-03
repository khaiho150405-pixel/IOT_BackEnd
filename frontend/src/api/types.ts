export type Role = 'owner' | 'admin' | 'member' | 'guest';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  expiresAt: string | null;
}

export interface SensorView {
  temperature: number | null;
  humidity: number | null;
  receivedAt: string;
  stale: boolean;
}

/**
 * One device as the backend sends it. The public (guest) view carries only the fields up to
 * `canChat`; the rest exist for signed-in accounts and grow as the backend adds diagnostics.
 */
export interface DeviceView {
  id: string;
  name: string;
  connected: boolean;
  ledEnabled?: boolean | null;
  sensor: SensorView | null;
  alerts: unknown[];
  canControl: boolean;
  canChat: boolean;
  busy?: boolean;
  roomId?: string | null;
  lastSeenAt?: string | null;
  connectedAt?: string;
  rssiDbm?: number | null;
  uptimeMs?: number | null;
  bootAt?: string | null;
  resetReason?: string | null;
  sampledAt?: string | null;
  /** True: `bootAt` is receive time minus uptime, not a clock reading from the board. */
  bootAtEstimated?: boolean;
  /** When the backend received the board's last LED ACK (owner view; latency mode G1). */
  ledAckAt?: string | null;
  /** Song playing now (from the app or a voice turn); ids are null for a voice turn's song. */
  playing?: { playbackId: string | null; trackId: string | null; title: string | null } | null;
}

/** Live event envelope pushed to signed-in clients (PLAN 3.2). */
export interface LiveEvent {
  type: string;
  eventId: string;
  /** null for events not tied to one device (settings). */
  deviceId: string | null;
  at: string;
  /** Id of the changed item (conversation, schedule, alert, rule), when there is one. */
  refId?: string;
}

export type ServerState = 'online' | 'reconnecting' | 'offline';
export type DeviceState = 'online' | 'offline' | 'unknown';

export interface Connection {
  server: ServerState;
  device: { state: DeviceState; lastSampleAt: string | null };
}
