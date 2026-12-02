import type { Http } from './http';
import type { SessionApi } from './session';
import type { DeviceView, LiveEvent, ServerState } from './types';

/** The slice of WebSocket this client uses, so tests can swap in a fake. */
export interface SocketLike {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code?: number }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface LiveState {
  server: ServerState;
  /** null until the first snapshot of the current session arrives. */
  devices: DeviceView[] | null;
  /** When (Date.now) the current `devices` arrived. */
  devicesAt: number | null;
  source: 'live' | 'http' | null;
}

export interface LiveDeps {
  session: SessionApi;
  http: Http;
  createSocket?: (url: string) => SocketLike;
  location?: { protocol: string; host: string };
  /** HTTP fallback interval while the socket is down (PLAN 3.3: 5 s). */
  pollMs?: number;
}

const BACKOFF_BASE_MS = 1000;
const BACKOFF_MAX_MS = 15_000;
const SEEN_LIMIT = 500;

/**
 * Keeps the device snapshot fresh: WebSocket first, HTTP every 5 s when the socket is down.
 * Rules (PLAN 3.3): newer live data beats a late HTTP answer, reconnects are spaced out, events
 * missed while away are fetched with the cursor, credentials are resent after each refresh.
 */
export class LiveClient {
  private state: LiveState = { server: 'reconnecting', devices: null, devicesAt: null, source: null };
  private readonly listeners = new Set<() => void>();
  private readonly eventHandlers = new Set<(event: LiveEvent) => void>();
  private readonly resetHandlers = new Set<() => void>();
  private socket: SocketLike | null = null;
  private generation = 0;
  private liveReady = false;
  private httpOk: boolean | null = null;
  private attempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private pollTimer: ReturnType<typeof setInterval> | undefined;
  private polling = false;
  private seq = 0;
  private lastLiveSeq = 0;
  private cursor: string | null = null;
  private readonly seen = new Set<string>();
  private identity: string | null = null;
  private lastSessionVersion = 0;
  private unsubscribeSession?: () => void;
  private started = false;

  constructor(private readonly deps: LiveDeps) {}

  // ---- store surface (useSyncExternalStore) ----
  getState = (): LiveState => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  onEvent(handler: (event: LiveEvent) => void): () => void {
    this.eventHandlers.add(handler);
    return () => { this.eventHandlers.delete(handler); };
  }
  /** Fires when the server says the cursor is too old: reload whatever the screen shows. */
  onReset(handler: () => void): () => void {
    this.resetHandlers.add(handler);
    return () => { this.resetHandlers.delete(handler); };
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const session = this.deps.session.getState();
    this.identity = session.user?.id ?? null;
    this.lastSessionVersion = session.version;
    this.unsubscribeSession = this.deps.session.subscribe(() => this.onSession());
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.kick);
      document.addEventListener('visibilitychange', this.onVisibility);
    }
    this.open();
    this.ensurePolling();
  }

  stop(): void {
    this.started = false;
    this.unsubscribeSession?.();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.kick);
      document.removeEventListener('visibilitychange', this.onVisibility);
    }
    this.closeSocket();
    clearTimeout(this.reconnectTimer);
    this.stopPolling();
  }

  /** Re-reads the snapshot over HTTP now (used after a cursor reset). */
  async reloadSnapshot(): Promise<void> {
    await this.poll();
  }

  // ---- connection ----
  private set(patch: Partial<LiveState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  private refreshServerState(): void {
    const server: ServerState = this.liveReady ? 'online' : this.httpOk === false ? 'offline' : 'reconnecting';
    if (server !== this.state.server) this.set({ server });
  }

  private open(): void {
    if (this.socket) this.closeSocket();
    const generation = ++this.generation;
    const where = this.deps.location ?? window.location;
    const url = `${where.protocol === 'https:' ? 'wss:' : 'ws:'}//${where.host}/api/live`;
    const socket = (this.deps.createSocket ?? ((target: string) => new WebSocket(target) as unknown as SocketLike))(url);
    this.socket = socket;
    socket.onopen = () => { if (generation === this.generation) void this.sendCredentials(socket, generation); };
    socket.onmessage = event => { if (generation === this.generation) void this.onMessage(event.data, socket, generation); };
    socket.onclose = event => { if (generation === this.generation) void this.onClosed(event.code, generation); };
    socket.onerror = () => { /* close always follows */ };
  }

  private closeSocket(): void {
    this.generation++;
    const socket = this.socket;
    this.socket = null;
    this.liveReady = false;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      try { socket.close(); } catch { /* already closed */ }
    }
  }

  private async sendCredentials(socket: SocketLike, generation: number): Promise<void> {
    const token = this.deps.session.getState().user ? await this.deps.session.getAccessToken() : null;
    if (generation !== this.generation) return;
    try { socket.send(JSON.stringify(token ? { type: 'auth', token } : { type: 'guest' })); } catch { /* closing */ }
  }

  private async onMessage(raw: unknown, socket: SocketLike, generation: number): Promise<void> {
    let message: { type?: string; devices?: DeviceView[]; event?: LiveEvent };
    try { message = JSON.parse(String(raw)); } catch { return; }
    switch (message.type) {
      case 'ready':
        this.liveReady = true;
        this.attempts = 0;
        this.stopPolling();
        this.refreshServerState();
        void this.catchUp();
        break;
      case 'devices':
        if (Array.isArray(message.devices)) this.applyLive(message.devices);
        break;
      case 'event':
        if (message.event) this.handleEvent(message.event);
        break;
      case 'auth_required':
      case 'auth_failed': {
        // The server stopped pushing or closed: renew the token, then identify again.
        const token = await this.deps.session.refresh().catch(() => null);
        if (token && generation === this.generation) void this.sendCredentials(socket, generation);
        break;
      }
    }
  }

  private async onClosed(code: number | undefined, generation: number): Promise<void> {
    this.socket = null;
    this.liveReady = false;
    this.refreshServerState();
    this.ensurePolling();
    if (code === 4401) {
      await this.deps.session.refresh().catch(() => null);
      if (generation !== this.generation) return; // the session change already restarted the socket
    }
    this.scheduleReconnect(code === 4401 ? 0 : undefined);
  }

  private scheduleReconnect(delay?: number): void {
    clearTimeout(this.reconnectTimer);
    if (!this.started) return;
    const base = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** this.attempts);
    const wait = delay ?? Math.round(base * (0.8 + Math.random() * 0.4));
    this.attempts++;
    this.reconnectTimer = setTimeout(() => { if (this.started) this.open(); }, wait);
  }

  /** The browser came back online or the tab became visible: do not wait for the backoff. */
  private kick = (): void => {
    if (!this.started || this.liveReady) return;
    clearTimeout(this.reconnectTimer);
    this.attempts = 0;
    this.closeSocket();
    this.open();
    void this.poll();
  };

  private onVisibility = (): void => {
    if (document.visibilityState === 'visible') this.kick();
  };

  // ---- data ----
  private applyLive(devices: DeviceView[]): void {
    this.lastLiveSeq = ++this.seq;
    this.set({ devices, devicesAt: Date.now(), source: 'live' });
  }

  private async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    const startedSeq = ++this.seq;
    const signedIn = !!this.deps.session.getState().user;
    try {
      const body = await this.deps.http.get<{ devices?: DeviceView[] }>(
        signedIn ? '/api/devices' : '/api/public/devices', { auth: signedIn, timeoutMs: 4000 });
      this.httpOk = true;
      // A live snapshot that arrived while this request was in flight is newer: keep it.
      if (startedSeq > this.lastLiveSeq && Array.isArray(body?.devices) && this.identityMatches(signedIn)) {
        this.set({ devices: body.devices, devicesAt: Date.now(), source: 'http' });
      }
    } catch {
      this.httpOk = false;
    } finally {
      this.polling = false;
      this.refreshServerState();
    }
  }

  private identityMatches(signedIn: boolean): boolean {
    return signedIn === !!this.deps.session.getState().user;
  }

  private ensurePolling(): void {
    if (this.pollTimer || !this.started) return;
    this.pollTimer = setInterval(() => { void this.poll(); }, this.deps.pollMs ?? 5000);
    void this.poll();
  }

  private stopPolling(): void {
    clearInterval(this.pollTimer);
    this.pollTimer = undefined;
  }

  // ---- events and cursor ----
  private handleEvent(event: LiveEvent): void {
    if (!event.eventId || this.seen.has(event.eventId)) return;
    this.seen.add(event.eventId);
    if (this.seen.size > SEEN_LIMIT) this.seen.delete(this.seen.values().next().value as string);
    this.cursor = event.eventId;
    for (const handler of [...this.eventHandlers]) handler(event);
  }

  private async catchUp(): Promise<void> {
    if (!this.deps.session.getState().user) return;
    const fresh = this.cursor === null;
    try {
      // Without a cursor the server answers { reset: true, cursor }: that is where a new client starts.
      const body = await this.deps.http.get<{ reset?: boolean; events?: LiveEvent[]; cursor?: string | null }>(
        fresh ? '/api/live/events' : `/api/live/events?after=${encodeURIComponent(this.cursor as string)}`);
      if (body?.reset) {
        this.cursor = body.cursor ?? null;
        this.seen.clear();
        if (!fresh) {
          void this.reloadSnapshot();
          for (const handler of [...this.resetHandlers]) handler();
        }
        return;
      }
      for (const event of body?.events ?? []) this.handleEvent(event);
    } catch { /* the endpoint is optional; screens reload their own data on mount */ }
  }

  // ---- session changes ----
  private onSession(): void {
    const session = this.deps.session.getState();
    if (session.version === this.lastSessionVersion) return;
    this.lastSessionVersion = session.version;
    const identity = session.user?.id ?? null;
    if (identity === this.identity) {
      // Same person with a fresh token: identify again on the open socket.
      if (this.socket && this.liveReady) void this.sendCredentials(this.socket, this.generation);
      return;
    }
    // Signed in, signed out or another account: drop private data and start over.
    this.identity = identity;
    this.cursor = null;
    this.seen.clear();
    this.closeSocket();
    clearTimeout(this.reconnectTimer);
    this.attempts = 0;
    this.stopPolling();
    this.set({ devices: null, devicesAt: null, source: null, server: 'reconnecting' });
    this.httpOk = null;
    this.open();
    this.ensurePolling();
  }
}
