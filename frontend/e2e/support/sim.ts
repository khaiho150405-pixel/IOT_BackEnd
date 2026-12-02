/**
 * Test controls for the simulated ESP32 and the stubs behind backend/scripts/e2e-server.mjs
 * (control API described in docs/web/CONTRACTS.md, "E2E"). This is the one place that knows how the
 * e2e backend is steered.
 */
export type AckMode = 'ok' | 'slow' | 'drop' | 'mismatch';

export interface Sim {
  /** Board connects to / closes its link to the backend. */
  setDevice(connected: boolean): Promise<void>;
  /** Known state before each test: board connected, ACKs on time, stubs healthy. */
  reset(): Promise<void>;
  ack(mode: AckMode, delayMs?: number): Promise<void>;
  sensor(temperature: number | null, humidity: number | null, valid?: boolean): Promise<void>;
  /** Stops sending and answering without closing the socket (a silent drop). */
  freeze(): Promise<void>;
  /** Uptime back to 0 with a reset reason code. */
  reboot(resetReason?: number | null): Promise<void>;
  /** Reconnects with uptime continuing (not a boot). */
  reconnect(): Promise<void>;
  /** A voice turn: the board is busy while it lasts. */
  speak(): Promise<void>;
  ollama(config: { delayMs?: number; fail?: boolean; down?: boolean }): Promise<void>;
  bridge(config: { transcript?: string; delayMs?: number; fail?: boolean; down?: boolean }): Promise<void>;
  info(): Promise<{ deviceId: string | null; simConnected: boolean; ledEnabled: boolean | null }>;
}

export function createSim(controlUrl: string): Sim {
  const call = async (method: 'GET' | 'POST', path: string, body: unknown = {}) => {
    const response = await fetch(`${controlUrl}${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: method === 'POST' ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${await response.text()}`);
    return response.json() as Promise<Record<string, unknown>>;
  };
  const post = (path: string, body?: unknown) => call('POST', path, body).then(() => undefined);
  const sim: Sim = {
    setDevice: connected => post(connected ? '/sim/connect' : '/sim/close'),
    async reset() {
      await post('/ollama', { delayMs: 0, fail: false, down: false });
      await post('/bridge', { delayMs: 0, fail: false, down: false });
      await post('/sim/ack', { mode: 'ok', delayMs: 0 });
      await post('/sim/close'); // also clears a frozen link
      await post('/sim/connect');
      await post('/sim/sensor', { temperature: 27.4, humidity: 61, valid: true });
    },
    ack: (mode, delayMs) => post('/sim/ack', { mode, delayMs }),
    sensor: (temperature, humidity, valid = true) => post('/sim/sensor', { temperature, humidity, valid }),
    freeze: () => post('/sim/freeze'),
    reboot: resetReason => post('/sim/reboot', resetReason === undefined ? {} : { resetReason }),
    reconnect: () => post('/sim/reconnect'),
    speak: () => post('/sim/speak'),
    ollama: config => post('/ollama', config),
    bridge: config => post('/bridge', config),
    info: async () => (await call('GET', '/info')) as never,
  };
  return sim;
}
