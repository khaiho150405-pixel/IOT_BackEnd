import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { createHttp } from '../../api/http';
import type { LiveState } from '../../api/live';
import { ServicesProvider } from '../../api/services';
import type { Services } from '../../api/services';
import { fakeSession, jsonResponse } from '../../api/testing';
import type { DeviceView } from '../../api/types';
import { ToastProvider } from '../../ui';

export const device = (patch: Partial<DeviceView> = {}): DeviceView => ({
  id: 'esp-1', name: 'ESP32 00:01', connected: true, ledEnabled: false, busy: false,
  sensor: { temperature: 27.4, humidity: 61, receivedAt: new Date().toISOString(), stale: false },
  alerts: [], canControl: true, canChat: true, playing: null, ...patch,
});

type Handler = (path: string, init: RequestInit) => Response | Promise<Response>;

/** Services with a scripted fetch and a live store the test can change; no timers, no sockets. */
export function setup(options: { signedIn?: boolean; live?: Partial<LiveState>; fetch?: Handler } = {}) {
  const calls: Array<{ path: string; init: RequestInit }> = [];
  const handler: Handler = options.fetch ?? (() => jsonResponse(200, {}));
  const fetchImpl = vi.fn(async (path: string, init: RequestInit) => {
    calls.push({ path, init });
    return handler(path, init);
  });
  const session = fakeSession({ signedIn: options.signedIn ?? true });
  const http = createHttp({ session, fetch: fetchImpl as never, canSend: () => true });
  let state: LiveState = { server: 'online', devices: [device()], devicesAt: Date.now(), source: 'live', ...options.live };
  const listeners = new Set<() => void>();
  const live = {
    getState: () => state, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    start: vi.fn(), stop: vi.fn(), onEvent: () => () => {}, onReset: () => () => {},
  };
  const services = { session, http, live } as unknown as Services;
  return {
    services, calls, session,
    setLive(patch: Partial<LiveState>) { state = { ...state, ...patch }; for (const l of [...listeners]) l(); },
    renderUi(ui: ReactElement) {
      return render(
        <ServicesProvider services={services}>
          <ToastProvider><MemoryRouter>{ui}</MemoryRouter></ToastProvider>
        </ServicesProvider>,
      );
    },
  };
}

/** A fetch that stays pending until the test calls `release`. */
export function deferred() {
  let release: (response: Response) => void = () => {};
  const promise = new Promise<Response>(resolve => { release = resolve; });
  return { promise, release };
}

export { jsonResponse };
