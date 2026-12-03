import { Brackets, DataSource, SelectQueryBuilder } from 'typeorm';
import { DateUtils } from 'typeorm/util/DateUtils';
import { resetReasonLabel } from '../device-control/diagnostics';
import type { LogFilter, LogItem, LogKey, LogLevel, LogTab } from './query';
import { compareKey, keyOf, matchesText } from './query';
import { redactFields } from './redact';

/**
 * Database sources of the tabs "Thao tác" and "Thiết bị". Each source pages its own table on
 * (time, id) with the same cursor; `mergePage` merges them. Ids carry a prefix per source
 * ("audit:", "sched:"...), so equal times still order the same way across sources.
 */
export interface Source {
  tab: LogTab;
  /** Filter keys this source can produce (?source=). */
  keys: readonly string[];
  prefix: string;
  entity: string;
  /** Time column (rows where it is null are skipped). */
  at: string;
  /** Levels this source can produce; skipped when the filter wants none of them. */
  levels: readonly LogLevel[];
  /** SQL for ?level= / ?source= on this table (alias "r"). */
  where(builder: SelectQueryBuilder<any>, filter: LogFilter): void;
  /** Raw text columns ?q= searches in SQL. */
  qColumns: readonly string[];
  /** Fixed words of the messages this source builds: when ?q= is inside one, any row may match (checked after redaction). */
  texts: readonly string[];
  /** Extra SQL alternative for ?q= (audit: action codes whose label matches). */
  qExtra?(needle: string): { sql: string; params: Record<string, unknown> } | null;
  map(row: any): LogItem;
}

const ACTIONS: Record<string, string> = {
  'led:on': 'Bật đèn', 'led:off': 'Tắt đèn', led_on: 'Bật đèn', led_off: 'Tắt đèn', led: 'Đổi đèn', led_style: 'Đổi màu đèn',
  'music:play': 'Phát nhạc', 'music:stop': 'Dừng nhạc', music_play: 'Phát nhạc', music_stop: 'Dừng nhạc',
  chat: 'Gửi câu cho trợ lý', text: 'Gửi câu cho trợ lý', voice: 'Nói với trợ lý',
  'auth:login': 'Đăng nhập', 'auth:logout': 'Đăng xuất', 'auth:setup': 'Tạo tài khoản chủ', 'auth:password': 'Đổi mật khẩu',
  'user:create': 'Tạo tài khoản', 'user:update': 'Sửa tài khoản', 'user:delete': 'Xóa tài khoản',
  'room:create': 'Tạo phòng', 'room:delete': 'Xóa phòng', 'device:update': 'Sửa thiết bị',
  'push:subscribe': 'Bật thông báo đẩy', 'push:unsubscribe': 'Tắt thông báo đẩy',
  'alert:settings': 'Đổi ngưỡng cảnh báo', 'assistant:settings': 'Đổi cài đặt trợ lý',
  'device:view': 'Xem thiết bị', 'device:control': 'Điều khiển thiết bị', 'device:chat': 'Trò chuyện', 'device:manage': 'Quản lý thiết bị',
  'user:manage': 'Quản lý tài khoản', 'audit:view': 'Xem nhật ký',
};
export const actionLabel = (action: string) => ACTIONS[action] ?? action;

const AUDIT_LEVEL: Record<LogLevel, string[]> = { info: ['ok'], warn: ['denied'], error: ['error'] };
const SCHEDULE_LEVEL: Record<LogLevel, string[]> = { info: ['ok', 'running'], warn: ['missed', 'unconfirmed'], error: ['failed'] };
const RULE_LEVEL: Record<LogLevel, string[]> = { info: ['ok', 'running', 'skipped'], warn: ['unconfirmed'], error: ['failed'] };
const levelOf = (table: Record<LogLevel, string[]>, value: string): LogLevel =>
  (Object.keys(table) as LogLevel[]).find(level => table[level].includes(value)) ?? 'info';
const valuesFor = (table: Record<LogLevel, string[]>, levels: LogLevel[]) => levels.flatMap(level => table[level]);

const SCHEDULE_RESULT: Record<string, string> = { ok: 'đã chạy', running: 'đang chạy', failed: 'lỗi', missed: 'bỏ lỡ', unconfirmed: 'chưa xác nhận' };
const RULE_RESULT: Record<string, string> = { ok: 'đã chạy', running: 'đang chạy', failed: 'lỗi', skipped: 'bỏ qua', unconfirmed: 'chưa xác nhận' };
const ALERT_CLOSE: Record<string, string> = { recovered: 'giá trị trở lại bình thường', online: 'ESP32 trực tuyến lại', disabled: 'tắt cảnh báo', restart: 'backend khởi động lại' };
const DEVICE_MESSAGE: Record<string, string> = { connected: 'ESP32 đã kết nối', disconnected: 'ESP32 mất kết nối', ack_timeout: 'ESP32 không xác nhận lệnh (ACK timeout)' };
/** Reset reasons that mean a crash (panic, watchdogs, brownout). */
const CRASH_REASONS = [4, 5, 6, 7, 9];
const bootLevel = (reason: number | null): LogLevel => reason === 1 ? 'info' : reason !== null && CRASH_REASONS.includes(reason) ? 'error' : 'warn';

const iso = (value: Date | string) => new Date(value).toISOString();
const item = (fields: Omit<LogItem, 'actor' | 'action' | 'result' | 'detail' | 'deviceId'> & Partial<LogItem>): LogItem =>
  ({ deviceId: null, actor: null, action: null, result: null, detail: null, ...fields });

export const SOURCES: Source[] = [
  {
    tab: 'actions', keys: ['web', 'app', 'voice', 'mqtt', 'system'], prefix: 'audit:', entity: 'AuditLog', at: 'at', levels: ['info', 'warn', 'error'],
    qColumns: ['r.detail', 'r.action', 'r.username', 'r.ip', 'r.deviceId'], texts: [],
    qExtra(needle) {
      const codes = Object.keys(ACTIONS).filter(code => ACTIONS[code].toLowerCase().includes(needle));
      return codes.length ? { sql: 'r.action IN (:...labelCodes)', params: { labelCodes: codes } } : null;
    },
    where(b, f) {
      if (f.levels) b.andWhere('r.result IN (:...auditResults)', { auditResults: valuesFor(AUDIT_LEVEL, f.levels) });
      const keys = f.sources?.filter(s => this.keys.includes(s));
      if (keys) b.andWhere('r.source IN (:...auditSources)', { auditSources: keys });
    },
    map: (r): LogItem => item({ id: `audit:${r.id}`, tab: 'actions', at: iso(r.at), level: levelOf(AUDIT_LEVEL, r.result), source: r.source,
      message: actionLabel(r.action), deviceId: r.deviceId ?? null, actor: r.username, action: r.action, result: r.result,
      detail: [r.detail, r.ip ? `IP ${r.ip}` : ''].filter(Boolean).join(' · ') || null }),
  },
  {
    tab: 'actions', keys: ['schedule'], prefix: 'sched:', entity: 'WebScheduleRun', at: 'dueAt', levels: ['info', 'warn', 'error'],
    qColumns: ['r.detail', 'r.deviceId'], texts: ['lịch bật đèn', 'lịch tắt đèn', ...Object.values(SCHEDULE_RESULT)],
    where(b, f) {
      if (f.levels) b.andWhere('r.result IN (:...schedResults)', { schedResults: valuesFor(SCHEDULE_LEVEL, f.levels) });
    },
    map: (r): LogItem => item({ id: `sched:${r.id}`, tab: 'actions', at: iso(r.dueAt), level: levelOf(SCHEDULE_LEVEL, r.result), source: 'schedule',
      message: `Lịch ${r.action === 'led_on' ? 'bật' : 'tắt'} đèn: ${SCHEDULE_RESULT[r.result] ?? r.result}`, deviceId: r.deviceId,
      actor: 'lịch', action: r.action, result: r.result, detail: r.detail ?? null }),
  },
  {
    tab: 'actions', keys: ['rule'], prefix: 'rule:', entity: 'WebRuleRun', at: 'triggeredAt', levels: ['info', 'warn', 'error'],
    qColumns: ['r.trigger', 'r.detail', 'r.deviceId'], texts: ['luật chạy', ...Object.values(RULE_RESULT)],
    where(b, f) {
      if (f.levels) b.andWhere('r.result IN (:...ruleResults)', { ruleResults: valuesFor(RULE_LEVEL, f.levels) });
    },
    map: (r): LogItem => item({ id: `rule:${r.id}`, tab: 'actions', at: iso(r.triggeredAt), level: levelOf(RULE_LEVEL, r.result), source: 'rule',
      message: `Luật chạy: ${RULE_RESULT[r.result] ?? r.result}`, deviceId: r.deviceId, actor: 'luật', action: 'rule', result: r.result,
      detail: [r.trigger, r.detail].filter(Boolean).join(' · ') || null }),
  },
  {
    tab: 'actions', keys: ['alert'], prefix: 'alert-open:', entity: 'WebAlertEvent', at: 'openedAt', levels: ['warn'],
    qColumns: ['r.message', 'r.kind', 'r.deviceId'], texts: ['cảnh báo: ', 'giá trị', 'ngưỡng'],
    where() { /* one level, one source */ },
    map: (r): LogItem => item({ id: `alert-open:${r.id}`, tab: 'actions', at: iso(r.openedAt), level: 'warn', source: 'alert',
      message: `Cảnh báo: ${r.message}`, deviceId: r.deviceId, actor: 'cảnh báo', action: r.kind, result: 'opened',
      detail: r.value === null || r.value === undefined ? null : `giá trị ${r.value}, ngưỡng ${r.threshold}` }),
  },
  {
    tab: 'actions', keys: ['alert'], prefix: 'alert-close:', entity: 'WebAlertEvent', at: 'closedAt', levels: ['info'],
    qColumns: ['r.message', 'r.kind', 'r.deviceId'], texts: ['hết cảnh báo: ', ...Object.values(ALERT_CLOSE)],
    where() { /* one level, one source */ },
    map: (r): LogItem => item({ id: `alert-close:${r.id}`, tab: 'actions', at: iso(r.closedAt), level: 'info', source: 'alert',
      message: `Hết cảnh báo: ${r.message}`, deviceId: r.deviceId, actor: 'cảnh báo', action: r.kind, result: 'closed',
      detail: r.closeReason ? ALERT_CLOSE[r.closeReason] ?? r.closeReason : null }),
  },
  {
    tab: 'device', keys: ['connection', 'ack'], prefix: 'dev:', entity: 'WebDeviceEvent', at: 'at', levels: ['info', 'warn', 'error'],
    qColumns: ['r.detail', 'r.kind', 'r.deviceId'], texts: Object.values(DEVICE_MESSAGE),
    where(b, f) {
      if (f.levels) b.andWhere('r.level IN (:...devLevels)', { devLevels: f.levels });
      if (f.sources) {
        const kinds = [...(f.sources.includes('connection') ? ['connected', 'disconnected'] : []), ...(f.sources.includes('ack') ? ['ack_timeout'] : [])];
        b.andWhere('r.kind IN (:...devKinds)', { devKinds: kinds });
      }
    },
    map: (r): LogItem => item({ id: `dev:${r.id}`, tab: 'device', at: iso(r.at), level: r.level, source: r.kind === 'ack_timeout' ? 'ack' : 'connection',
      message: DEVICE_MESSAGE[r.kind] ?? r.kind, deviceId: r.deviceId, action: r.kind, result: r.kind, detail: r.detail ?? null }),
  },
  {
    tab: 'device', keys: ['boot'], prefix: 'boot:', entity: 'WebDeviceBoot', at: 'observedAt', levels: ['info', 'warn', 'error'],
    qColumns: ['r.deviceId'], texts: ['esp32 khởi động lại: không rõ lý do', 'giây trước đó',
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(code => `ESP32 khởi động lại: ${resetReasonLabel(code)}`)],
    where(b, f) {
      if (!f.levels) return;
      const levels = f.levels;
      b.andWhere(new Brackets(w => {
        if (levels.includes('error')) w.orWhere('r.resetReason IN (:...crashReasons)', { crashReasons: CRASH_REASONS });
        if (levels.includes('info')) w.orWhere('r.resetReason = 1');
        if (levels.includes('warn')) w.orWhere('(r.resetReason IS NULL OR (r.resetReason <> 1 AND r.resetReason NOT IN (:...crashReasons)))', { crashReasons: CRASH_REASONS });
      }));
    },
    map: (r): LogItem => {
      const code: number | null = r.resetReason ?? null;
      const uptime = typeof r.previousUptimeMs === 'number' ? `chạy được ${Math.round(r.previousUptimeMs / 1000)} giây trước đó` : null;
      return item({ id: `boot:${r.id}`, tab: 'device', at: iso(r.observedAt), level: bootLevel(code), source: 'boot',
        message: `ESP32 khởi động lại: ${resetReasonLabel(code) ?? 'không rõ lý do'}`, deviceId: r.deviceId, action: 'boot',
        result: code === null ? null : String(code), detail: uptime });
    },
  },
];

/** Applies the cursor (older than) or follow key (newer than) on a prefixed id space. */
function applyKey(b: SelectQueryBuilder<any>, source: Source, at: (date: Date) => unknown, key: LogKey, direction: 'before' | 'after') {
  const op = direction === 'before' ? '<' : '>';
  const p = source.prefix;
  const params: Record<string, unknown> = { keyAt: at(new Date(key.at)) };
  // Equal times: compare ids inside this source's prefix, or decide by the prefix alone.
  let same: string | null;
  if (key.id.startsWith(p)) { same = `r.id ${op} :keyId`; params.keyId = key.id.slice(p.length); }
  else {
    const head = key.id.slice(0, p.length);
    same = (direction === 'before' ? p < head : p > head) ? '1 = 1' : null;
  }
  b.andWhere(new Brackets(w => {
    w.where(`r.${source.at} ${op} :keyAt`, params);
    if (same) w.orWhere(new Brackets(eq => eq.where(`r.${source.at} = :keyAt`, params).andWhere(same!, params)));
  }));
}

export interface SourcePage {
  /** Redacted items that pass the text check. */
  items: LogItem[];
  /** Keys of every row read (also those the text check dropped), in read order. */
  scanned: LogKey[];
  more: boolean;
}

const LOWER = 'aiot_lower';
const unicodeLower = (value: unknown) => typeof value === 'string' ? value.toLowerCase() : value;

/**
 * SQLite's LOWER() only folds ASCII ("Độ ẩm" stays "Độ"): on sql.js a Unicode-aware aiot_lower()
 * is registered on the connection; PostgreSQL's LOWER() already folds Unicode. sql.js drops user
 * functions on every export(), which TypeORM's autoSave runs after each write on a file database,
 * so the function is registered again before every search query (create_function replaces it).
 */
function lowerFunction(db: DataSource): string {
  if (db.options.type === 'postgres') return 'LOWER';
  const connection = (db.driver as any).databaseConnection;
  if (!connection || typeof connection.create_function !== 'function') return 'LOWER';
  connection.create_function(LOWER, unicodeLower);
  return LOWER;
}

/** Rows of one source as items (redacted), plus whether the table has more beyond them. */
export async function readSource(db: DataSource, source: Source, filter: LogFilter, take: number): Promise<SourcePage> {
  const postgres = db.options.type === 'postgres';
  const at = (date: Date) => postgres ? date : DateUtils.mixedDateToUtcDatetimeString(date);
  const b = db.getRepository(source.entity).createQueryBuilder('r').where(`r.${source.at} IS NOT NULL`);
  source.where(b, filter);
  if (filter.deviceId) b.andWhere('r.deviceId = :deviceId', { deviceId: filter.deviceId });
  const needle = filter.q?.toLowerCase();
  let lower: string | undefined;
  // A word of the built message ("lịch", "mất kết nối") may match any row: then only the check after redaction filters.
  if (needle && !source.texts.some(text => text.toLowerCase().includes(needle))) {
    const pattern = `%${needle.replace(/[\\%_]/g, char => `\\${char}`)}%`;
    const extra = source.qExtra?.(needle);
    lower = lowerFunction(db);
    b.andWhere(new Brackets(w => {
      for (const column of source.qColumns) w.orWhere(`${lower}(${column}) LIKE :pattern ESCAPE '\\'`, { pattern });
      if (extra) w.orWhere(extra.sql, extra.params);
    }));
  }
  if (filter.from) b.andWhere(`r.${source.at} >= :from`, { from: at(filter.from) });
  if (filter.to) b.andWhere(`r.${source.at} <= :to`, { to: at(filter.to) });
  if (filter.before) applyKey(b, source, at, filter.before, 'before');
  if (filter.newer) applyKey(b, source, at, filter.newer, 'after');
  const order = filter.newer ? 'ASC' : 'DESC';
  const query = () => b.orderBy(`r.${source.at}`, order).addOrderBy('r.id', order).limit(take + 1).getMany();
  let rows;
  try {
    rows = await query();
  } catch (error) {
    // Another request's write (autoSave → export) may land between registering and running: once more.
    if (lower !== LOWER || !String((error as Error)?.message).includes(`no such function: ${LOWER}`)) throw error;
    lowerFunction(db);
    rows = await query();
  }
  const mapped = rows.slice(0, take).map(row => source.map(row));
  // Search runs on what the owner sees: a secret matched in the raw text must not reveal itself.
  const items = mapped.map(i => redactFields(i as unknown as Record<string, unknown>) as unknown as LogItem).filter(i => matchesText(i, filter.q));
  return { items, scanned: mapped.map(keyOf), more: rows.length > take };
}

export function sourcesFor(filter: Pick<LogFilter, 'tab' | 'sources' | 'levels'>): Source[] {
  return SOURCES.filter(s => s.tab === filter.tab && (!filter.sources || s.keys.some(k => filter.sources!.includes(k))) &&
    (!filter.levels || s.levels.some(l => filter.levels!.includes(l))));
}

/**
 * One page across several ordered lists. Each list read at most `limit` rows, so the first
 * `limit` keys of the union are complete (nothing unread can sort between them). Rows the text
 * check dropped still move the cursor. Normal pages go to older items; `newer` pages read
 * upwards from the follow key (oldest new rows first) so following can continue without gaps.
 * Returns the items newest first, the window's oldest/newest keys, and whether rows remain.
 */
export function mergePage(lists: SourcePage[], limit: number, newer: boolean) {
  const scanned = lists.flatMap(l => l.scanned).sort((a, b) => newer ? compareKey(a, b) : compareKey(b, a));
  const window = scanned.slice(0, limit);
  const edge = window[window.length - 1];
  const inWindow = (key: LogKey) => !!edge && (newer ? compareKey(key, edge) <= 0 : compareKey(key, edge) >= 0);
  const items = lists.flatMap(l => l.items).filter(i => inWindow(keyOf(i))).sort((a, b) => compareKey(keyOf(b), keyOf(a)));
  const more = scanned.length > limit || lists.some(l => l.more);
  const newest = newer ? edge : window[0];
  return { items, edge: edge ?? null, newest: newest ?? null, more };
}
