import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { createHttp } from './http';
import type { Http } from './http';
import { LiveClient } from './live';
import type { LiveState } from './live';
import { createSession } from './session';
import type { SessionApi, SessionState } from './session';
import { deriveConnection, primaryDevice } from './connection';
import type { Connection, DeviceView } from './types';

export interface Services {
  session: SessionApi;
  http: Http;
  live: LiveClient;
}

/** Wires the real client objects. Tests build their own `Services` and pass them to the provider. */
export function createServices(): Services {
  const session = createSession();
  // Commands refuse to leave the browser when it is offline or the backend is known to be down.
  const ref: { live?: LiveClient } = {};
  const http = createHttp({
    session,
    canSend: () => navigator.onLine !== false && ref.live?.getState().server !== 'offline',
  });
  const live = new LiveClient({ session, http });
  ref.live = live;
  return { session, http, live };
}

const ServicesContext = createContext<Services | null>(null);

export function ServicesProvider({ services, children }: { services: Services; children: ReactNode }) {
  useEffect(() => {
    services.live.start();
    return () => services.live.stop();
  }, [services]);
  return <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>;
}

export function useServices(): Services {
  const services = useContext(ServicesContext);
  if (!services) throw new Error('ServicesProvider is missing');
  return services;
}

export const useHttp = (): Http => useServices().http;

export function useSession(): SessionState & { signedIn: boolean; session: SessionApi } {
  const { session } = useServices();
  const state = useSyncExternalStore(session.subscribe, session.getState);
  return { ...state, signedIn: !!state.user, session };
}

export function useLiveState(): LiveState {
  const { live } = useServices();
  return useSyncExternalStore(live.subscribe, live.getState);
}

/** A clock that ticks, so "snapshot too old" turns into `unknown` without a new message. */
function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function useConnection(): Connection {
  const live = useLiveState();
  const now = useNow();
  return useMemo(() => deriveConnection(live, now), [live, now]);
}

export function useDevices(): { devices: DeviceView[] | null; primary: DeviceView | null; live: LiveState } {
  const live = useLiveState();
  return { devices: live.devices, primary: primaryDevice(live.devices), live };
}
