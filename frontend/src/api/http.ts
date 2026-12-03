import { ApiError, mapError } from './errors';
import type { SessionApi } from './session';

/** PLAN 3.3: sending → confirmed | failed | unconfirmed | not-sent. */
export type CommandState = 'sending' | 'confirmed' | 'failed' | 'unconfirmed' | 'not-sent';
export type FinalCommandState = Exclude<CommandState, 'sending'>;

export interface CommandSpec {
  method?: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  body?: unknown;
  /** Reuse a key only for the same user intent; a new click means a new key. */
  key?: string;
  /**
   * Looks the real state up after a reply was lost. Returns true when the intended effect is
   * visible (for example the LED already has the requested state).
   */
  reconcile?: () => Promise<boolean>;
}

export interface CommandResult<T> {
  state: FinalCommandState;
  key: string;
  data?: T;
  error?: ApiError;
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  key?: string;
  /** false for public endpoints that must not carry credentials. */
  auth?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface HttpDeps {
  session: SessionApi;
  fetch?: typeof fetch;
  uuid?: () => string;
  /** False when a command cannot even leave the browser (offline, server known to be down). */
  canSend?: () => boolean;
  timeoutMs?: number;
}

export interface Http {
  /** Raw response for ok statuses (CSV, blobs). Refreshes the token once on 401. */
  fetchRaw(path: string, options?: RequestOptions): Promise<Response>;
  get<T>(path: string, options?: Omit<RequestOptions, 'method' | 'body'>): Promise<T>;
  send<T>(method: string, path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  command<T>(spec: CommandSpec, onState?: (state: CommandState) => void): Promise<CommandResult<T>>;
}

const DEFAULT_TIMEOUT_MS = 15_000;

export function createHttp(deps: HttpDeps): Http {
  const doFetch = deps.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const uuid = deps.uuid ?? (() => crypto.randomUUID());
  const canSend = deps.canSend ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);

  async function attempt(path: string, options: RequestOptions, token: string | null): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    options.signal?.addEventListener('abort', () => controller.abort(), { once: true });
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.key) headers['Idempotency-Key'] = options.key;
    try {
      return await doFetch(path, {
        method: options.method ?? 'GET',
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        cache: 'no-store',
        signal: controller.signal,
      });
    } catch {
      throw new ApiError('NETWORK', 'Network error');
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchRaw(path: string, options: RequestOptions = {}): Promise<Response> {
    const useAuth = options.auth !== false;
    let token = useAuth ? await deps.session.getAccessToken().catch(() => null) : null;
    let response = await attempt(path, options, token);
    if (response.status === 401 && token) {
      // The server rejected the token before running anything, so one retry with the same
      // Idempotency-Key cannot duplicate an effect.
      token = await deps.session.refresh().catch(() => null);
      if (!token) throw mapError(401, await response.json().catch(() => ({})));
      response = await attempt(path, options, token);
    }
    if (!response.ok) throw mapError(response.status, await response.json().catch(() => ({})));
    return response;
  }

  async function parse<T>(response: Response): Promise<T> {
    if (response.status === 204) return undefined as T;
    return (await response.json().catch(() => undefined)) as T;
  }

  async function command<T>(spec: CommandSpec, onState?: (state: CommandState) => void): Promise<CommandResult<T>> {
    const key = spec.key ?? uuid();
    const finish = (state: FinalCommandState, extra: { data?: T; error?: ApiError } = {}): CommandResult<T> => {
      onState?.(state);
      return { state, key, ...extra };
    };
    onState?.('sending');
    if (!canSend()) return finish('not-sent', { error: new ApiError('NETWORK', 'Trình duyệt đang ngoại tuyến') });
    try {
      const response = await fetchRaw(spec.path, { method: spec.method ?? 'POST', body: spec.body, key });
      return finish('confirmed', { data: await parse<T>(response) });
    } catch (error) {
      const apiError = error instanceof ApiError ? error : new ApiError('UNKNOWN', String(error));
      // The command left the browser but no usable answer came back: never send it again,
      // look the real state up instead.
      if (apiError.code === 'NETWORK' || apiError.code === 'ACK_TIMEOUT') {
        onState?.('unconfirmed');
        if (spec.reconcile) {
          const confirmed = await spec.reconcile().catch(() => false);
          if (confirmed) return finish('confirmed', { error: apiError });
        }
        return { state: 'unconfirmed', key, error: apiError };
      }
      return finish('failed', { error: apiError });
    }
  }

  return {
    fetchRaw,
    get: async <T>(path: string, options: Omit<RequestOptions, 'method' | 'body'> = {}) =>
      parse<T>(await fetchRaw(path, options)),
    send: async <T>(method: string, path: string, body?: unknown, options: RequestOptions = {}) =>
      parse<T>(await fetchRaw(path, { ...options, method, body })),
    command,
  };
}
