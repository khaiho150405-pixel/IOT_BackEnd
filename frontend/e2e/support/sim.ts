/**
 * Test controls for the simulated board and server. This is the one place that knows how the e2e
 * backend is steered, so swapping the fake server for backend/scripts/e2e-server.mjs touches only
 * this file.
 */
export interface Sim {
  /** Board connects to / drops off the backend. */
  setDevice(connected: boolean): Promise<void>;
  /** Back to a known state before each test. */
  reset(): Promise<void>;
  stats(): Promise<{ refreshCount: number }>;
}

export function createSim(baseURL: string): Sim {
  const post = async (path: string, body: unknown = {}) => {
    const response = await fetch(`${baseURL}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${path} → ${response.status}`);
  };
  return {
    setDevice: connected => post('/__sim/device', { connected }),
    reset: () => post('/__sim/reset'),
    stats: async () => (await fetch(`${baseURL}/__sim/stats`)).json() as Promise<{ refreshCount: number }>,
  };
}
