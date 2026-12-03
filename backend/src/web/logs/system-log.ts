import { randomBytes } from 'node:crypto';
import { format } from 'node:util';
import type { LogItem, LogLevel } from './query';
import { redact } from './redact';

/**
 * Tab "Hệ thống": the last lines the backend printed (console.log/info/warn/error/debug),
 * including the voice bridge (AiotService prints its output as "Local voice: ..."). The console
 * is wrapped, not replaced: every line still reaches the terminal and backend.log unchanged.
 * Lines are redacted when they are recorded, so the buffer never holds a secret.
 */
export const RING_SIZE = 2000;
export const MAX_LINE = 2000;

export interface SystemLine {
  id: string;
  at: number;
  level: LogLevel;
  source: string;
  message: string;
  deviceId: string | null;
  private: boolean;
}

/** Where a line comes from, from its usual prefix; the rest is "backend". */
const SOURCES: Array<[RegExp, string]> = [
  [/^\[AI Decision\]|^Voice (latency|capture)|^\[Say\]/, 'voice'],
  [/^Local voice|voice bridge|^\[Bridge\]/i, 'bridge'],
  [/ollama|^\[Ollama\]/i, 'ollama'],
  [/\bTTS\b|voice unavailable|Prepared (response|timeout) voice/i, 'tts'],
  [/^(WebSocket|Device |Heartbeat|Mic level|Replacing stale|\[Timer\]|Music )/, 'esp32'],
  [/mqtt|home assistant/i, 'mqtt'],
  [/^\[(Auth|Session|Push)\]/, 'auth'],
  [/^\[DB\]/, 'db'],
];
/** Conversation content: visible to the owner in the API only (whole screen is owner-only), never pushed live. */
const PRIVATE = /^\[AI Decision\]|Transcript:|Reply:/;
const DEVICE_ID = /\b(?:for|from|device|Device|on)\s+([A-Z0-9]{2}(?::[A-Z0-9]{2}){5}|[A-Za-z0-9_-]{3,40}:[0-9A-F:]{8,})/;
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

export function classify(message: string): { source: string; private: boolean; deviceId: string | null } {
  const source = SOURCES.find(([pattern]) => pattern.test(message))?.[1] ?? 'backend';
  const device = DEVICE_ID.exec(message)?.[1].replace(/:+$/, '') ?? null;
  return { source, private: PRIVATE.test(message), deviceId: device };
}

export class SystemLog {
  readonly boot = `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  private seq = 0;
  private lines: SystemLine[] = [];
  private listeners = new Set<(line: SystemLine) => void>();

  constructor(readonly size = RING_SIZE) {}

  /** The line as it would be stored (redacted, classified), without storing it (log files). */
  preview(level: LogLevel, text: string, at = Date.now(), extra: Partial<Pick<SystemLine, 'source' | 'deviceId' | 'private'>> = {}): SystemLine {
    let message = redact(text.replace(ANSI, '')).trim();
    if (message.length > MAX_LINE) message = `${message.slice(0, MAX_LINE)}…`;
    return { id: '', at, level, ...classify(message), ...extra, message };
  }

  record(level: LogLevel, text: string, at = Date.now(), extra: Partial<Pick<SystemLine, 'source' | 'deviceId' | 'private'>> = {}): SystemLine {
    const line = { ...this.preview(level, text, at, extra), id: `sys:${this.boot}-${String(++this.seq).padStart(9, '0')}` };
    this.lines.push(line);
    if (this.lines.length > this.size) this.lines.splice(0, this.lines.length - this.size);
    for (const listener of this.listeners) {
      try { listener(line); } catch { /* a listener must never break logging */ }
    }
    return line;
  }

  subscribe(listener: (line: SystemLine) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Oldest first (copy). */
  all(): SystemLine[] { return [...this.lines]; }

  /** The newest line matching `pattern` recorded at or after `since` (disconnect reasons). */
  lastMatching(pattern: RegExp, since: number): SystemLine | undefined {
    for (let i = this.lines.length - 1; i >= 0 && this.lines[i].at >= since; i--) if (pattern.test(this.lines[i].message)) return this.lines[i];
    return undefined;
  }

  clear() { this.lines = []; }
}

export function toItem(line: SystemLine): LogItem {
  return { id: line.id, tab: 'system', at: new Date(line.at).toISOString(), level: line.level, source: line.source, message: line.message,
    deviceId: line.deviceId, actor: null, action: null, result: null, detail: null, ...(line.private ? { private: true as const } : {}) };
}

/** The process-wide buffer (the console is process-wide too). */
export const systemLog = new SystemLog();

const METHODS: Array<[keyof Console & ('log' | 'info' | 'warn' | 'error' | 'debug'), LogLevel]> =
  [['log', 'info'], ['info', 'info'], ['debug', 'info'], ['warn', 'warn'], ['error', 'error']];
let installs = 0;
let originals: Partial<Record<string, (...args: unknown[]) => void>> = {};
let recording = false;

/**
 * Wraps console methods so each call is also recorded in `log`. Reference counted: the last
 * uninstall puts the original methods back. A line printed while recording (a listener that
 * logs) is not recorded again.
 */
export function installConsoleCapture(log: SystemLog = systemLog): () => void {
  if (installs++ === 0) {
    originals = {};
    for (const [method, level] of METHODS) {
      const original = console[method].bind(console) as (...args: unknown[]) => void;
      originals[method] = console[method] as never;
      (console as any)[method] = (...args: unknown[]) => {
        original(...args);
        if (recording) return;
        recording = true;
        try { log.record(level, format(...args)); } catch { /* never break the caller */ } finally { recording = false; }
      };
    }
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--installs === 0) for (const [method] of METHODS) if (originals[method]) (console as any)[method] = originals[method];
  };
}
