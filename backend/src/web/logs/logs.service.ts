import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DateUtils } from 'typeorm/util/DateUtils';
import { AiotGateway } from '../../aiot/aiot.gateway';
import { AuthService } from '../../auth/auth.service';
import type { AuditInput } from '../../auth/auth.service';
import { DatabaseService } from '../db/database.service';
import { isDemoMode } from '../demo/demo-mode';
import { LiveEvents } from '../live/live-events';
import { ServiceProbes } from '../system/probes';
import { WebError } from '../errors';
import { seedDemoLogs } from './demo';
import type { DeviceEventKind, DeviceEventRow } from './entities';
import { listLogFiles, logDir, readTailLines, resolveLogFile } from './log-files';
import type { LogFileInfo } from './log-files';
import {
  LogFilter, LogItem, LogKey, LogLevel, LogTab, compareKey, decodeKey, encodeKey, keyOf, logsCsv, matchesFilter, matchesText, parseLimit,
} from './query';
import { actionLabel, mergePage, readSource, sourcesFor } from './sources';
import { SystemLog, installConsoleCapture, systemLog, toItem } from './system-log';

/** At most one live notice per tab in this window (the client then reads the new lines). */
export const NOTICE_EVERY_MS = 1500;
/** Device events older than this are removed at start-up. */
export const DEVICE_EVENT_DAYS = 90;
export const STATUS_EVERY_MS = 60_000;
const MAX_FILE_LINES = 20_000;

export interface LogsPage {
  /** Newest first. */
  items: LogItem[];
  /** Pass as ?cursor= for older items; null at the end. */
  nextCursor: string | null;
  /** Pass as ?newer= to get only what arrives after this page (live follow); null when the tab is empty. */
  followCursor: string | null;
  /** With ?newer=: more new items than one page; call again with followCursor. */
  more: boolean;
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const CLOSE_CODES: Record<number, string> = {
  1000: 'đóng bình thường', 1001: 'thiết bị rời đi', 1006: 'đứt đột ngột (mất mạng hoặc mất điện)', 1008: 'sai giao thức', 1011: 'lỗi phía máy chủ',
};

/**
 * Package LG (Nhật ký): reads the three tabs, records ESP32 connection events, keeps the
 * in-process buffer of console lines and announces new lines on /api/live as
 * { type: 'log.line', deviceId: null, refId: <tab> } (owner channel only, throttled, no content).
 */
@Injectable()
export class LogsService implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
  readonly log: SystemLog = systemLog;
  private releaseConsole?: () => void;
  private stops: Array<() => void> = [];
  private lastNotice = new Map<LogTab, number>();
  private pending = new Map<LogTab, NodeJS.Timeout>();
  private statusTimer?: NodeJS.Timeout;
  private status = new Map<string, string>();
  private writes: Promise<unknown> = Promise.resolve();
  /** Time of the last device event recorded (ms), so the next one is strictly later. */
  private lastEventAt = 0;
  private demoDir?: string;

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(LiveEvents) private readonly events: LiveEvents,
    @Optional() @Inject(AuthService) private readonly auth?: AuthService,
    @Optional() @Inject(AiotGateway) private readonly gateway?: AiotGateway,
    @Optional() @Inject(ServiceProbes) private readonly probes?: ServiceProbes,
  ) {}

  onModuleInit() {
    this.releaseConsole = installConsoleCapture(this.log);
    this.stops.push(this.log.subscribe(() => this.notify('system')));
  }

  async onApplicationBootstrap() {
    if (this.gateway) {
      this.gateway.onPresence((deviceId, online) => this.presence(deviceId, online));
      this.stops.push(this.gateway.diagnostics.onBoot(() => this.notify('device', 500)));
    }
    if (this.auth?.onAudit) this.stops.push(this.auth.onAudit(entry => this.audited(entry)));
    this.stops.push(this.events.subscribe(event => {
      if (['schedule.ran', 'rule.ran', 'alert.opened', 'alert.closed'].includes(event.type)) this.notify('actions', 300);
    }));
    try {
      const dataDir = await this.database.dataDir();
      if (isDemoMode(dataDir)) {
        this.demoDir = dataDir;
        await seedDemoLogs(await this.database.dataSource(), this.log, Date.now());
      }
      await this.prune(Date.now());
    } catch (error) {
      console.warn(`[Logs] Start-up maintenance failed: ${(error as Error).message}`);
    }
    if (this.probes && process.env.AIOT_LOG_STATUS !== 'false') {
      const check = () => { void this.checkStatus(); };
      const first = setTimeout(check, 5000);
      first.unref();
      this.statusTimer = setInterval(check, STATUS_EVERY_MS);
      this.statusTimer.unref();
      this.stops.push(() => clearTimeout(first));
    }
  }

  async onModuleDestroy() {
    for (const stop of this.stops) stop();
    this.stops = [];
    for (const timer of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
    clearInterval(this.statusTimer);
    this.releaseConsole?.();
    await this.idle();
  }

  /** Resolves when every device event handed in so far is stored (tests). */
  idle(): Promise<void> { return this.writes.then(() => undefined, () => undefined); }

  // ------------------------------------------------------------------ live notice

  /** Announces new lines of `tab` at most once per NOTICE_EVERY_MS; never synchronously (no re-entry from console). */
  notify(tab: LogTab, minDelay = 0) {
    if (this.pending.has(tab)) return;
    const wait = Math.max(minDelay, (this.lastNotice.get(tab) ?? 0) + NOTICE_EVERY_MS - Date.now());
    const timer = setTimeout(() => {
      this.pending.delete(tab);
      this.lastNotice.set(tab, Date.now());
      try { this.events.publish({ type: 'log.line', deviceId: null, refId: tab }); } catch { /* never break logging */ }
    }, Math.max(0, wait));
    timer.unref?.();
    this.pending.set(tab, timer);
  }

  // ------------------------------------------------------------------ collection

  private presence(deviceId: string, online: boolean) {
    const now = Date.now();
    if (online) {
      const peer = this.log.lastMatching(/^WebSocket connected from /, now - 15_000)?.message.replace(/^WebSocket connected from /, '');
      this.record(deviceId, 'connected', 'info', peer ? `Kết nối từ ${peer}` : null, now);
      return;
    }
    const id = escapeRegex(deviceId);
    const reasons: string[] = [];
    const heartbeat = this.log.lastMatching(new RegExp(`^Heartbeat timeout for ${id}: .*?(\\d+) s`), now - 60_000);
    if (heartbeat) reasons.push(`Mất nhịp tim (${/(\d+) s/.exec(heartbeat.message)?.[1] ?? '?'} giây không phản hồi)`);
    const closed = this.log.lastMatching(new RegExp(`^WebSocket closed for ${id}: (\\d+)`), now - 10_000);
    const match = closed && /: (\d+) ?(.*?) after (\d+) s/.exec(closed.message);
    if (match) {
      const code = Number(match[1]);
      reasons.push(`mã ${code}${CLOSE_CODES[code] ? ` (${CLOSE_CODES[code]})` : ''}${match[2] ? `: ${match[2]}` : ''}`);
      reasons.push(`đã kết nối ${match[3]} giây`);
    }
    this.record(deviceId, 'disconnected', 'warn', reasons.join(' · ') || null, now);
  }

  private audited(entry: AuditInput) {
    this.notify('actions', 100);
    if (entry.result === 'error' && entry.deviceId && /acknowledg|ACK_TIMEOUT|ack timeout/i.test(entry.detail ?? ''))
      this.record(entry.deviceId, 'ack_timeout', 'warn', `${actionLabel(entry.action)}: ESP32 không xác nhận trong thời gian chờ`, Date.now());
  }

  /**
   * Stores one device event (in order) and announces it. Events of the same millisecond (connect,
   * then a lost link, then an ACK timeout) get 1 ms apart, so (time desc, id) lists them newest
   * first in the order they happened instead of by their random ids.
   */
  record(deviceId: string, kind: DeviceEventKind, level: LogLevel, detail: string | null, at: number): Promise<void> {
    at = Math.max(at, this.lastEventAt + 1);
    this.lastEventAt = at;
    const row: DeviceEventRow = { id: randomUUID(), deviceId: deviceId.slice(0, 64), at: new Date(at), kind, level, detail: detail?.slice(0, 240) ?? null };
    const write = this.writes.then(async () => {
      const db = await this.database.dataSource();
      await db.getRepository('WebDeviceEvent').insert(row);
      this.notify('device', 100);
    }).catch(error => console.warn(`[Logs] Device event not stored: ${(error as Error).message}`));
    this.writes = write;
    return write;
  }

  private async prune(now: number) {
    const db = await this.database.dataSource();
    const cutoff = new Date(now - DEVICE_EVENT_DAYS * 86_400_000);
    const value = db.options.type === 'postgres' ? cutoff : DateUtils.mixedDateToUtcDatetimeString(cutoff);
    await db.getRepository('WebDeviceEvent').createQueryBuilder().delete().where('"at" < :cutoff', { cutoff: value }).execute();
  }

  /** One line in "Hệ thống" when Ollama, the voice bridge or its TTS changes state (read-only probes, no inference). */
  async checkStatus() {
    if (!this.probes) return;
    const [ollama, bridge] = await Promise.all([this.probes.ollama().catch(() => null), this.probes.bridge().catch(() => null)]);
    const states: Array<[string, string, LogLevel, string]> = [];
    if (ollama) states.push(['ollama', ollama.reachable && ollama.modelReady !== false ? 'ok' : 'down', ollama.reachable && ollama.modelReady !== false ? 'info' : 'warn',
      ollama.reachable ? `[Ollama] ${ollama.modelReady === false ? `Chưa có model ${ollama.model}` : `Sẵn sàng (${ollama.model})`}` : `[Ollama] ${ollama.message}`]);
    if (bridge) {
      states.push(['bridge', bridge.reachable ? 'ok' : 'down', bridge.reachable ? 'info' : 'warn',
        bridge.reachable ? `[Bridge] Voice bridge sẵn sàng (ASR ${bridge.asr ?? '?'})` : `[Bridge] ${bridge.message}`]);
      if (bridge.reachable) states.push(['tts', bridge.tts ? 'ok' : 'down', bridge.tts ? 'info' : 'warn',
        bridge.tts ? `[TTS] Bộ đọc ${bridge.tts} sẵn sàng` : '[TTS] Voice bridge không báo bộ đọc (TTS)']);
    }
    for (const [name, state, level, message] of states) {
      if (this.status.get(name) === state) continue;
      this.status.set(name, state);
      this.log.record(level, message, Date.now(), { source: name });
    }
  }

  // ------------------------------------------------------------------ reading

  async list(filter: LogFilter): Promise<LogsPage> {
    const page = filter.tab === 'system' ? this.systemPage(filter) : await this.dbPage(filter);
    const { items, edge, newest, more } = page;
    if (filter.newer) {
      const follow = newest ?? filter.newer;
      return { items, nextCursor: null, followCursor: encodeKey(follow), more };
    }
    return { items, nextCursor: more && edge ? encodeKey(edge) : null, followCursor: newest ? encodeKey(newest) : null, more: false };
  }

  private async dbPage(filter: LogFilter) {
    const db = await this.database.dataSource();
    const lists = await Promise.all(sourcesFor(filter).map(source => readSource(db, source, filter, filter.limit)));
    return mergePage(lists, filter.limit, !!filter.newer);
  }

  private systemPage(filter: LogFilter) {
    const lines = this.log.all().map(toItem).filter(item => matchesFilter(item, filter, false));
    // Newest first, or oldest new ones first when following.
    lines.sort((a, b) => filter.newer ? compareKey(keyOf(a), keyOf(b)) : compareKey(keyOf(b), keyOf(a)));
    const window = lines.slice(0, filter.limit);
    const edge = window.length ? keyOf(window[window.length - 1]) : null;
    const items = window.filter(item => matchesText(item, filter.q)).sort((a, b) => compareKey(keyOf(b), keyOf(a)));
    const newest = filter.newer ? edge : window.length ? keyOf(window[0]) : null;
    return { items, edge, newest, more: lines.length > filter.limit };
  }

  /** Every matching item up to filter.limit (CSV), newest first, read page by page. */
  async exportItems(filter: LogFilter): Promise<LogItem[]> {
    const all: LogItem[] = [];
    let before: LogKey | undefined;
    for (let guard = 0; all.length < filter.limit && guard < 200; guard++) {
      const chunk = Math.min(500, filter.limit - all.length);
      const page = filter.tab === 'system' ? this.systemPage({ ...filter, before, limit: chunk }) :
        await this.dbPage({ ...filter, before, limit: chunk });
      all.push(...page.items);
      if (!page.more || !page.edge) break;
      before = page.edge;
    }
    return all.slice(0, filter.limit);
  }

  async csv(filter: LogFilter): Promise<string> { return logsCsv(await this.exportItems(filter)); }

  // ------------------------------------------------------------------ files

  /** Folder of log files: AIOT_LOG_DIR (default backend/logs); the demo reads only its own .demo/logs. */
  async dir(): Promise<string> {
    const dataDir = this.demoDir ?? await this.database.dataDir();
    return logDir(process.env, isDemoMode(dataDir) ? dataDir : undefined);
  }

  async files(): Promise<LogFileInfo[]> { return listLogFiles(await this.dir()); }

  /**
   * Lines of one file, last line first. Cursor = index of the next (older) line from the end.
   * Level from the words of the line (lines of *.err.log are at least warnings); time from a leading ISO timestamp, else the file's time.
   */
  async readFile(name: unknown, raw: Record<string, unknown>) {
    const file = resolveLogFile(await this.dir(), name);
    const limit = parseLimit(raw.limit);
    const levels = typeof raw.level === 'string' && raw.level ? raw.level.split(',') : undefined;
    if (levels?.some(level => !['info', 'warn', 'error'].includes(level))) throw new WebError('VALIDATION', 'level chỉ nhận: info, warn, error.');
    const q = typeof raw.q === 'string' ? raw.q.trim().slice(0, 200) : '';
    let start = 0;
    if (typeof raw.cursor === 'string' && raw.cursor) {
      const key = decodeKey(raw.cursor);
      if (!/^file:\d+$/.test(key.id)) throw new WebError('VALIDATION', 'cursor không hợp lệ.');
      start = Number(key.id.slice(5));
    }
    const { lines, truncated, modifiedAt } = readTailLines(file);
    // The supervisor writes the backend's stderr to backend-<time>.err.log: warnings at least.
    const stderr = /\.err\.(log|txt)$/i.test(file);
    const kept = lines.slice(-MAX_FILE_LINES);
    const items: LogItem[] = [];
    let index = start;
    for (; index < kept.length && items.length < limit; index++) {
      const text = kept[kept.length - 1 - index];
      const stamp = /^\[?(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)/.exec(text)?.[1];
      const at = stamp && !Number.isNaN(Date.parse(stamp)) ? new Date(stamp) : modifiedAt;
      const level: LogLevel = /\b(error|exception|traceback|fatal|lỗi)\b/i.test(text) ? 'error' :
        stderr || /\b(warn(ing)?|cảnh báo)\b/i.test(text) ? 'warn' : 'info';
      const line = this.log.preview(level, text, at.getTime());
      const item: LogItem = { ...toItem(line), id: `file:${kept.length - 1 - index}` };
      if ((!levels || levels.includes(level)) && matchesText(item, q)) items.push(item);
    }
    const nextCursor = index < kept.length ? encodeKey({ at: 0, id: `file:${index}` }) : null;
    return { name, items, nextCursor, truncated: truncated || lines.length > MAX_FILE_LINES };
  }
}

