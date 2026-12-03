import type { BadgeVariant } from '../../components/ui/badge';

/** Tabs of GET /api/logs (backend src/web/logs/query.ts) and their names on screen. */
export type LogTab = 'actions' | 'device' | 'system';
export type LogLevel = 'info' | 'warn' | 'error';

/** One line of GET /api/logs, already redacted by the backend. */
export interface LogItem {
  id: string;
  tab: LogTab;
  at: string;
  level: LogLevel;
  source: string;
  message: string;
  deviceId: string | null;
  actor: string | null;
  action: string | null;
  result: string | null;
  detail: string | null;
  /** Conversation content (voice transcript/reply). */
  private?: true;
}

export interface LogsPage {
  items: LogItem[];
  nextCursor: string | null;
  followCursor: string | null;
  more: boolean;
}

export interface LogFileInfo { name: string; size: number; modifiedAt: string }
export interface LogsMeta {
  tabs: Record<LogTab, string[]>;
  levels: LogLevel[];
  maxLimit: number;
  csvMaxRows: number;
  files: LogFileInfo[];
}
export interface LogFilePage { name: string; items: LogItem[]; nextCursor: string | null; truncated: boolean }

export const TABS: Array<{ tab: LogTab; label: string; slug: string; hint: string }> = [
  { tab: 'actions', label: 'Thao tác', slug: 'thao-tac', hint: 'Ai làm gì, trên thiết bị nào, kết quả ra sao; cả lần chạy của lịch, luật và cảnh báo.' },
  { tab: 'device', label: 'Thiết bị', slug: 'thiet-bi', hint: 'ESP32 kết nối, mất kết nối (kèm lý do), khởi động lại và lệnh không được xác nhận.' },
  { tab: 'system', label: 'Hệ thống', slug: 'he-thong', hint: 'Dòng log của backend và voice bridge: khởi động, lỗi, cảnh báo, trạng thái Ollama và TTS.' },
];
export const tabFromSlug = (slug: string | null): LogTab => TABS.find(t => t.slug === slug)?.tab ?? 'actions';
export const slugOf = (tab: LogTab) => TABS.find(t => t.tab === tab)!.slug;

export const LEVELS: Array<{ level: LogLevel; label: string; variant: BadgeVariant }> = [
  { level: 'info', label: 'Thông tin', variant: 'neutral' },
  { level: 'warn', label: 'Cảnh báo', variant: 'warning' },
  { level: 'error', label: 'Lỗi', variant: 'destructive' },
];
export const levelInfo = (level: LogLevel) => LEVELS.find(l => l.level === level) ?? LEVELS[0]!;

const SOURCE_LABELS: Record<string, string> = {
  web: 'Web', app: 'Ứng dụng', voice: 'Giọng nói', mqtt: 'MQTT', system: 'Tự động', schedule: 'Lịch', rule: 'Luật', alert: 'Cảnh báo',
  connection: 'Kết nối', boot: 'Khởi động lại', ack: 'Không xác nhận (ACK)',
  backend: 'Backend', esp32: 'ESP32', bridge: 'Voice bridge', ollama: 'Ollama', tts: 'Đọc giọng (TTS)', auth: 'Đăng nhập', db: 'Cơ sở dữ liệu',
};
export const sourceLabel = (source: string) => SOURCE_LABELS[source] ?? source;

/** The sources the backend offers when /api/logs/meta has not answered yet. */
export const DEFAULT_SOURCES: Record<LogTab, string[]> = {
  actions: ['web', 'app', 'voice', 'mqtt', 'system', 'schedule', 'rule', 'alert'],
  device: ['connection', 'boot', 'ack'],
  system: ['backend', 'esp32', 'bridge', 'ollama', 'tts', 'voice', 'mqtt', 'auth', 'db'],
};

const RESULT_LABELS: Record<string, string> = {
  ok: 'Thành công', denied: 'Bị từ chối', error: 'Lỗi', failed: 'Lỗi', unconfirmed: 'Chưa xác nhận', missed: 'Bỏ lỡ',
  skipped: 'Bỏ qua', running: 'Đang chạy', opened: 'Mở', closed: 'Đóng',
};
/** Result in words; restart codes and event kinds are already said by the message. */
export function resultLabel(item: Pick<LogItem, 'tab' | 'result'>): string | null {
  if (!item.result || item.tab !== 'actions') return null;
  return RESULT_LABELS[item.result] ?? item.result;
}

export interface Filters {
  q: string;
  levels: LogLevel[];
  source: string;
  /** yyyy-mm-dd (local day), inclusive. */
  from: string;
  to: string;
}
export const NO_FILTERS: Filters = { q: '', levels: [], source: '', from: '', to: '' };
export const hasFilters = (filters: Filters) => !!(filters.q.trim() || filters.levels.length || filters.source || filters.from || filters.to);

export const PAGE_SIZE = 50;

/** Query of GET /api/logs and /api/logs.csv; local days become ISO instants (00:00 to 23:59:59.999). */
export function logsQuery(tab: LogTab, filters: Filters, page: { cursor?: string | null; newer?: string | null; limit?: number | null } = {}): string {
  const params = new URLSearchParams({ tab });
  if (filters.levels.length && filters.levels.length < LEVELS.length) params.set('level', filters.levels.join(','));
  if (filters.source) params.set('source', filters.source);
  if (filters.from) params.set('from', new Date(`${filters.from}T00:00:00`).toISOString());
  if (filters.to) params.set('to', new Date(`${filters.to}T23:59:59.999`).toISOString());
  if (filters.q.trim()) params.set('q', filters.q.trim());
  if (page.cursor) params.set('cursor', page.cursor);
  if (page.newer) params.set('newer', page.newer);
  if (page.limit !== null) params.set('limit', String(page.limit ?? PAGE_SIZE));
  return params.toString();
}

/** Query of GET /api/logs/files/:name (level, text, cursor). */
export function fileQuery(filters: Filters, cursor?: string | null): string {
  const params = new URLSearchParams();
  if (filters.levels.length && filters.levels.length < LEVELS.length) params.set('level', filters.levels.join(','));
  if (filters.q.trim()) params.set('q', filters.q.trim());
  if (cursor) params.set('cursor', cursor);
  params.set('limit', String(PAGE_SIZE));
  return params.toString();
}

/** New lines on top, without the ones already shown. */
export function prepend(items: LogItem[], fresh: LogItem[]): LogItem[] {
  const known = new Set(items.map(item => item.id));
  return [...fresh.filter(item => !known.has(item.id)), ...items];
}

export function append(items: LogItem[], older: LogItem[]): LogItem[] {
  const known = new Set(items.map(item => item.id));
  return [...items, ...older.filter(item => !known.has(item.id))];
}

export function csvFileName(disposition: string | null, tab: LogTab): string {
  const match = /filename="?([^";]+)"?/i.exec(disposition ?? '');
  return match?.[1] ?? `nhat-ky-${tab}.csv`;
}

/** "1,2 MB", "380 KB", "512 B". */
export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
