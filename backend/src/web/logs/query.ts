import { WebError } from '../errors';
import { actionLabel } from './labels';

/**
 * Nhật ký (package LG): three tabs over different sources, one item shape, one query.
 * - actions: who did what (aiot_audit_logs) plus schedule runs, rule runs and alerts;
 * - device:  ESP32 connected / disconnected (with reason), restarts (reset reason), LED ACK timeouts;
 * - system:  backend and voice bridge lines (in-process ring buffer of the console).
 * Order: newest first, then id (descending) for equal times; `cursor` pages to older items,
 * `newer` asks only for items after the newest one the client has (live follow).
 */
export type LogTab = 'actions' | 'device' | 'system';
export type LogLevel = 'info' | 'warn' | 'error';
export const LOG_TABS: readonly LogTab[] = ['actions', 'device', 'system'];
export const LOG_LEVELS: readonly LogLevel[] = ['info', 'warn', 'error'];
export const TAB_SOURCES: Record<LogTab, readonly string[]> = {
  actions: ['web', 'app', 'voice', 'mqtt', 'system', 'schedule', 'rule', 'alert'],
  device: ['connection', 'boot', 'ack'],
  system: ['backend', 'esp32', 'bridge', 'ollama', 'tts', 'voice', 'mqtt', 'auth', 'db'],
};

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 100;
/** Rows of one CSV export (newest first). */
export const CSV_MAX_ROWS = 5000;

export interface LogItem {
  /** Unique across sources: "<source prefix>:<row id>". */
  id: string;
  tab: LogTab;
  at: string;
  level: LogLevel;
  source: string;
  /** One line in Vietnamese ("Bật đèn", "ESP32 mất kết nối"...). */
  message: string;
  deviceId: string | null;
  /** Account name for audit rows ("voice", "system" for automatic ones); null elsewhere. */
  actor: string | null;
  /** Raw action code (audit action, schedule action, alert kind, event kind). */
  action: string | null;
  /** ok | denied | error | failed | unconfirmed | missed | skipped | running | opened | closed ... */
  result: string | null;
  detail: string | null;
  /** Conversation content (voice transcript/reply): shown to the owner only, never in live events. */
  private?: true;
}

export interface LogKey { at: number; id: string }
export interface LogFilter {
  tab: LogTab;
  levels?: LogLevel[];
  sources?: string[];
  deviceId?: string;
  from?: Date;
  to?: Date;
  q?: string;
  /** Older than this item (next page). */
  before?: LogKey;
  /** Newer than this item (live follow). */
  newer?: LogKey;
  limit: number;
}

const invalid = (message: string): never => { throw new WebError('VALIDATION', message); };

export function encodeKey(key: LogKey): string {
  return Buffer.from(JSON.stringify([key.at, key.id])).toString('base64url');
}

export function decodeKey(value: string, name = 'cursor'): LogKey {
  try {
    const [at, id] = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (Number.isFinite(at) && typeof id === 'string' && id.length > 0 && id.length <= 160) return { at, id };
  } catch { /* falls through */ }
  return invalid(`${name} không hợp lệ.`);
}

export const keyOf = (item: Pick<LogItem, 'at' | 'id'>): LogKey => ({ at: Date.parse(item.at), id: item.id });

/** > 0 when a is newer than b (time, then id). */
export function compareKey(a: LogKey, b: LogKey): number {
  return a.at !== b.at ? a.at - b.at : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export const newestFirst = (a: LogItem, b: LogItem) => compareKey(keyOf(b), keyOf(a));

function list(value: unknown, name: string, allowed: readonly string[]): string[] | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 200) return invalid(`${name} không hợp lệ.`);
  const items = [...new Set(value.split(',').map(s => s.trim()).filter(Boolean))];
  for (const item of items) if (!allowed.includes(item)) invalid(`${name} chỉ nhận: ${allowed.join(', ')}.`);
  return items.length ? items : undefined;
}

function date(value: unknown, name: string): Date | undefined {
  if (value === undefined || value === '') return undefined;
  const parsed = typeof value === 'string' && value.length <= 40 ? new Date(value) : new Date(NaN);
  return Number.isNaN(parsed.getTime()) ? invalid(`${name} phải là thời điểm ISO.`) : parsed;
}

function text(value: unknown, name: string, max: number): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || [...value].length > max) return invalid(`${name} dài tối đa ${max} ký tự.`);
  return value.trim() || undefined;
}

export function parseLimit(value: unknown, max = MAX_LIMIT, fallback = DEFAULT_LIMIT): number {
  if (value === undefined || value === '') return fallback;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > max) invalid(`limit phải từ 1 đến ${max}.`);
  return limit;
}

/** ?tab=&level=&source=&deviceId=&from=&to=&q=&cursor=&newer=&limit= → filter (400 VALIDATION on bad input). */
export function parseLogQuery(raw: Record<string, unknown>, options: { csv?: boolean } = {}): LogFilter {
  const tab = (raw.tab === undefined || raw.tab === '' ? 'actions' : raw.tab) as LogTab;
  if (!LOG_TABS.includes(tab)) invalid(`tab chỉ nhận: ${LOG_TABS.join(', ')}.`);
  const from = date(raw.from, 'from'), to = date(raw.to, 'to');
  if (from && to && from > to) invalid('from phải trước to.');
  const deviceId = text(raw.deviceId, 'deviceId', 64);
  const cursor = options.csv ? undefined : text(raw.cursor, 'cursor', 300);
  const newer = options.csv ? undefined : text(raw.newer, 'newer', 300);
  if (cursor && newer) invalid('Chỉ dùng một trong cursor hoặc newer.');
  return {
    tab, levels: list(raw.level, 'level', LOG_LEVELS) as LogLevel[] | undefined, sources: list(raw.source, 'source', TAB_SOURCES[tab]),
    deviceId, from, to, q: text(raw.q, 'q', 200),
    before: cursor ? decodeKey(cursor) : undefined, newer: newer ? decodeKey(newer, 'newer') : undefined,
    limit: options.csv ? parseLimit(raw.limit, CSV_MAX_ROWS, CSV_MAX_ROWS) : parseLimit(raw.limit),
  };
}

/** Case-insensitive match of the visible text (after redaction). */
export function matchesText(item: LogItem, q: string | undefined): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  return [item.message, item.detail, item.actor, item.action, item.deviceId, item.source, item.result]
    .some(value => typeof value === 'string' && value.toLowerCase().includes(needle));
}

/** Filters shared by every source that is not a database query (ring buffer, files, merged lists). */
export function matchesFilter(item: LogItem, filter: LogFilter, checkText = true): boolean {
  const at = Date.parse(item.at), key = keyOf(item);
  return (!filter.levels || filter.levels.includes(item.level)) &&
    (!filter.sources || filter.sources.includes(item.source)) &&
    (!filter.deviceId || item.deviceId === filter.deviceId) &&
    (!filter.from || at >= filter.from.getTime()) && (!filter.to || at <= filter.to.getTime()) &&
    (!filter.before || compareKey(key, filter.before) < 0) && (!filter.newer || compareKey(key, filter.newer) > 0) &&
    (!checkText || matchesText(item, filter.q));
}

export const CSV_HEADER = ['thoi_diem', 'muc', 'nguon', 'thiet_bi', 'nguoi', 'hanh_dong', 'ket_qua', 'noi_dung', 'chi_tiet'];

function cell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  // A cell starting with = + - @ would run as a formula in a spreadsheet.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * What the CSV says a line is: the same text as the screen (the shared labels of labels.ts); a
 * code the table does not know, sent as the message itself, reads "Khác: <code>" like the badge.
 */
function csvMessage(item: LogItem): string {
  return item.action && item.message === item.action && !actionLabel(item.action) ? `Khác: ${item.message}` : item.message;
}

/**
 * UTF-8 with BOM (Excel shows Vietnamese), CRLF, one row per item in the order given. "hanh_dong"
 * keeps the raw code (machine-readable); "noi_dung" and "chi_tiet" are the Vietnamese text.
 */
export function logsCsv(items: LogItem[]): string {
  const rows = items.map(i => [i.at, i.level, i.source, i.deviceId, i.actor, i.action, i.result, csvMessage(i), i.detail].map(cell).join(','));
  return `﻿${[CSV_HEADER.join(','), ...rows].join('\r\n')}\r\n`;
}
