import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent, ReactNode } from 'react';
import { ChevronRight, CircleAlert, CircleX, Download, Info, Lock, Radio, Search, SlidersHorizontal, TriangleAlert, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/errors';
import { useHttp, useServices, useSession } from '../../api/services';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { NativeSelect } from '../../components/ui/native-select';
import { Sheet } from '../../components/ui/sheet';
import { Switch } from '../../components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { cn } from '../../lib/utils';
import { ScreenState, useToast } from '../../ui';
import type { Filters, LogFilePage, LogItem, LogLevel, LogsMeta, LogsPage as Page, LogTab } from './format';
import {
  DEFAULT_SOURCES, LEVELS, NO_FILTERS, TABS, append, csvFileName, fileQuery, formatSize, hasFilters, levelInfo, logsQuery, prepend,
  resultLabel, slugOf, sourceLabel, tabFromSlug,
} from './format';
import { actionText, detailText, messageText } from './labels';
import { WIDE_QUERY, useMediaQuery } from './useMediaQuery';

type Load =
  | { kind: 'loading' }
  | { kind: 'error'; error: ApiError }
  | { kind: 'ready'; items: LogItem[]; nextCursor: string | null };

const asApiError = (error: unknown) => (error instanceof ApiError ? error : new ApiError('UNKNOWN', String(error)));
const LEVEL_ICON: Record<LogLevel, LucideIcon> = { info: Info, warn: TriangleAlert, error: CircleX };
const FULL_STAMP = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'full', timeStyle: 'medium' });
const two = (value: number) => String(value).padStart(2, '0');
/** "08:00:05 03/12" (local time): seconds matter in a log. */
function stamp(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '—';
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())} ${two(d.getDate())}/${two(d.getMonth() + 1)}`;
}

/** First line of the message; the whole text is in the detail sheet. */
const headline = (text: string) => text.split('\n')[0] ?? '';

function LevelBadge({ level }: { level: LogLevel }) {
  const info = levelInfo(level);
  const Icon = LEVEL_ICON[level] ?? CircleAlert;
  return <Badge variant={info.variant} data-testid="log-level"><Icon aria-hidden="true" />{info.label}</Badge>;
}

/** Message as the owner reads it: action codes in Vietnamese, unknown ones as they are plus "Khác". */
function Message({ item }: { item: LogItem }) {
  const text = messageText(item);
  return (
    <>
      {!text.known && <Badge variant="outline" className="me-1.5 align-middle" data-testid="log-other">Khác</Badge>}
      {headline(text.label)}
    </>
  );
}

/** Desktop row (≥ 1024 px): one line, ~40 px; a click (or the message button) opens the detail sheet. */
function LogTableRow({ item, fresh, onOpen }: { item: LogItem; fresh: boolean; onOpen: () => void }) {
  const result = resultLabel(item);
  return (
    <TableRow data-testid="log-row" data-id={item.id} data-level={item.level} data-source={item.source} data-fresh={fresh || undefined}
      className="cursor-pointer data-fresh:bg-success-soft/60" onClick={onOpen}>
      <TableCell className="py-0.5 font-medium tabular-nums"><time dateTime={item.at}>{stamp(item.at)}</time></TableCell>
      <TableCell className="py-0.5"><LevelBadge level={item.level} /></TableCell>
      <TableCell className="truncate py-0.5"><Badge variant="outline" className="max-w-full" data-testid="log-source"><span className="truncate">{sourceLabel(item.source)}</span></Badge></TableCell>
      <TableCell className="py-0.5">
        <button type="button" data-slot="button" data-testid="log-open" onClick={event => { event.stopPropagation(); onOpen(); }}
          className="flex h-8 w-full min-w-0 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
          {item.private && <><Lock aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" /><span className="sr-only">Hội thoại, chỉ chủ xem</span></>}
          {fresh && <Badge variant="success">Mới</Badge>}
          <span className="min-w-0 truncate" data-testid="log-message">
            <Message item={item} />
            {item.detail && <span className="ms-2 text-muted-foreground">{detailText(item.detail)}</span>}
          </span>
        </button>
      </TableCell>
      <TableCell className="hidden truncate py-0.5 font-mono text-xs text-muted-foreground xl:table-cell">{item.deviceId ?? '—'}</TableCell>
      <TableCell className="truncate py-0.5 text-muted-foreground">{result ?? '—'}</TableCell>
    </TableRow>
  );
}

/** Phone card: compact; the message on two lines at most, the detail as one muted line; a tap opens the sheet. */
function LogCard({ item, fresh, onOpen }: { item: LogItem; fresh: boolean; onOpen: () => void }) {
  const result = resultLabel(item);
  const meta = [item.actor && `Bởi ${item.actor}`, item.deviceId, result].filter(Boolean).join(' · ');
  return (
    <li className="min-w-0 rounded-lg border bg-card data-fresh:ring-2 data-fresh:ring-ring" data-testid="log-row"
      data-id={item.id} data-level={item.level} data-source={item.source} data-fresh={fresh || undefined}>
      <button type="button" data-testid="log-open" onClick={onOpen}
        className="grid w-full min-w-0 gap-1 rounded-lg px-3 py-2 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
          <time className="font-semibold tabular-nums" dateTime={item.at}>{stamp(item.at)}</time>
          <LevelBadge level={item.level} />
          <Badge variant="outline" data-testid="log-source">{sourceLabel(item.source)}</Badge>
          {item.private && <Badge variant="secondary"><Lock aria-hidden="true" />Hội thoại, chỉ chủ xem</Badge>}
          {fresh && <Badge variant="success">Mới</Badge>}
          <ChevronRight aria-hidden="true" className="ms-auto size-4 text-muted-foreground" />
        </span>
        <span className="line-clamp-2 min-w-0 text-sm break-words [overflow-wrap:anywhere]" data-testid="log-message"><Message item={item} /></span>
        {(item.detail || meta) && (
          <span className="truncate text-xs text-muted-foreground">{[meta, item.detail && detailText(item.detail)].filter(Boolean).join(' · ')}</span>
        )}
      </button>
    </li>
  );
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-0.5">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm break-words [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** Everything of one line: full message and detail, who, which device, the action code with its label. */
function LogDetail({ item }: { item: LogItem }) {
  const text = messageText(item);
  const action = item.action ? actionText(item.action) : null;
  const result = resultLabel(item);
  const at = new Date(item.at);
  return (
    <dl className="grid min-w-0 gap-3" data-testid="log-detail">
      <div className="flex flex-wrap items-center gap-1.5">
        <LevelBadge level={item.level} />
        <Badge variant="outline">{sourceLabel(item.source)}</Badge>
        {item.private && <Badge variant="secondary"><Lock aria-hidden="true" />Hội thoại, chỉ chủ xem</Badge>}
      </div>
      <DetailRow label="Thời điểm"><time dateTime={item.at}>{Number.isNaN(at.getTime()) ? item.at : FULL_STAMP.format(at)}</time></DetailRow>
      <DetailRow label="Nội dung"><span className="whitespace-pre-wrap">{text.label}</span></DetailRow>
      {action && (
        <DetailRow label="Hành động">
          {!action.known && <Badge variant="outline" className="me-1.5">Khác</Badge>}
          {action.label}
        </DetailRow>
      )}
      {item.actor && <DetailRow label="Người/nguồn thực hiện">{item.actor}</DetailRow>}
      {item.deviceId && <DetailRow label="Thiết bị"><span className="font-mono text-xs">{item.deviceId}</span></DetailRow>}
      {result && <DetailRow label="Kết quả">{result}</DetailRow>}
      {item.detail && (
        <DetailRow label="Chi tiết">
          <span className="block rounded-md bg-muted px-3 py-2 font-mono text-xs whitespace-pre-wrap">{detailText(item.detail)}</span>
        </DetailRow>
      )}
    </dl>
  );
}

/** Nhật ký: three tabs of redacted logs, filters, cursor pages, live follow and CSV. Owner only. */
export function LogsPage() {
  const { user } = useSession();
  if (user?.role !== 'owner')
    return <ScreenState kind="forbidden" title="Chỉ chủ xem được Nhật ký" hint="Đăng nhập bằng tài khoản chủ để xem nhật ký thao tác, thiết bị và hệ thống." />;
  return <LogsScreen />;
}

function LogsScreen() {
  const http = useHttp();
  const { live } = useServices();
  const toast = useToast();
  const wide = useMediaQuery(WIDE_QUERY);
  const [params, setParams] = useSearchParams();
  const tab = tabFromSlug(params.get('tab'));
  const [meta, setMeta] = useState<LogsMeta | null>(null);
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [file, setFile] = useState('');
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [loadingMore, setLoadingMore] = useState(false);
  const [follow, setFollow] = useState(false);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [exporting, setExporting] = useState(false);
  /** Phone: the filters live in a sheet behind "Bộ lọc". */
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [detail, setDetail] = useState<LogItem | null>(null);
  /** Desktop: height of the sticky filter bar, so the table header sticks right under it. */
  const [barHeight, setBarHeight] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  const followCursor = useRef<string | null>(null);
  const pulling = useRef(false);
  const generation = useRef(0);
  const reading = file && tab === 'system' ? file : '';

  useEffect(() => {
    const controller = new AbortController();
    http.get<LogsMeta>('/api/logs/meta', { signal: controller.signal }).then(setMeta, () => undefined);
    return () => controller.abort();
  }, [http]);

  useEffect(() => {
    const element = bar.current;
    if (!wide || !element || typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(() => setBarHeight(element.offsetHeight));
    observer.observe(element);
    setBarHeight(element.offsetHeight);
    return () => observer.disconnect();
  }, [wide]);

  const fetchFirst = useCallback(async (signal?: AbortSignal) => {
    const run = ++generation.current;
    try {
      if (reading) {
        const page = await http.get<LogFilePage>(`/api/logs/files/${encodeURIComponent(reading)}?${fileQuery(filters)}`, { signal });
        if (signal?.aborted || run !== generation.current) return;
        followCursor.current = null;
        setLoad({ kind: 'ready', items: page.items, nextCursor: page.nextCursor });
      } else {
        const page = await http.get<Page>(`/api/logs?${logsQuery(tab, filters)}`, { signal });
        if (signal?.aborted || run !== generation.current) return;
        followCursor.current = page.followCursor;
        setLoad({ kind: 'ready', items: page.items, nextCursor: page.nextCursor });
      }
      setFresh(new Set());
    } catch (error) {
      if (signal?.aborted || run !== generation.current) return;
      setLoad(previous => previous.kind === 'ready' && (error as ApiError).code === 'NETWORK' ? previous :
        { kind: 'error', error: asApiError(error) });
    }
  }, [filters, http, reading, tab]);

  /** Live follow: lines newer than the newest one shown, put on top. */
  const pullNewer = useCallback(async () => {
    if (pulling.current || reading) return;
    if (!followCursor.current) { await fetchFirst(); return; }
    pulling.current = true;
    const run = generation.current;
    try {
      for (let round = 0; round < 5; round++) {
        const page: Page = await http.get<Page>(`/api/logs?${logsQuery(tab, filters, { newer: followCursor.current })}`);
        if (run !== generation.current) return;
        followCursor.current = page.followCursor ?? followCursor.current;
        if (page.items.length) {
          setLoad(previous => previous.kind === 'ready' ? { ...previous, items: prepend(previous.items, page.items) } : previous);
          setFresh(previous => new Set([...previous, ...page.items.map(item => item.id)]));
        }
        if (!page.more) break;
      }
    } catch {
      // The next notice (or the reconnect reset) tries again.
    } finally {
      pulling.current = false;
    }
  }, [fetchFirst, filters, http, reading, tab]);

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ kind: 'loading' });
    void fetchFirst(controller.signal);
    const offReset = live.onReset(() => { void fetchFirst(controller.signal); });
    return () => { controller.abort(); offReset(); };
  }, [fetchFirst, live]);

  useEffect(() => {
    if (!follow || reading) return undefined;
    void pullNewer();
    return live.onEvent(event => { if (event.type === 'log.line' && event.refId === tab) void pullNewer(); });
  }, [follow, live, pullNewer, reading, tab]);

  const more = async () => {
    if (load.kind !== 'ready' || !load.nextCursor || loadingMore) return;
    setLoadingMore(true);
    const run = generation.current;
    try {
      const page = reading ?
        await http.get<LogFilePage>(`/api/logs/files/${encodeURIComponent(reading)}?${fileQuery(filters, load.nextCursor)}`) :
        await http.get<Page>(`/api/logs?${logsQuery(tab, filters, { cursor: load.nextCursor })}`);
      if (run !== generation.current) return;
      setLoad(previous => previous.kind === 'ready' ? { kind: 'ready', items: append(previous.items, page.items), nextCursor: page.nextCursor } : previous);
    } catch (error) {
      toast.push('err', asApiError(error).userMessage);
    } finally {
      setLoadingMore(false);
    }
  };

  const exportCsv = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const response = await http.fetchRaw(`/api/logs.csv?${logsQuery(tab, filters, { limit: null })}`);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = csvFileName(response.headers.get('Content-Disposition'), tab);
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (error) {
      toast.push('err', error instanceof ApiError ? error.userMessage : 'Không tải được CSV.');
    } finally {
      setExporting(false);
    }
  };

  const changeTab = (next: string) => {
    const value = next as LogTab;
    if (value === tab) return;
    setParams(previous => { const copy = new URLSearchParams(previous); copy.set('tab', slugOf(value)); return copy; }, { replace: true });
    setDraft(NO_FILTERS);
    setFilters(NO_FILTERS);
    setFile('');
    setDetail(null);
  };
  const applyNow = (patch: Partial<Filters>) => { setDraft(previous => ({ ...previous, ...patch })); setFilters(previous => ({ ...previous, ...patch })); };
  const toggleLevel = (level: LogLevel) => {
    const levels = draft.levels.includes(level) ? draft.levels.filter(l => l !== level) : [...draft.levels, level];
    applyNow({ levels: LEVELS.map(l => l.level).filter(l => levels.includes(l)) });
  };
  const submit = (event: FormEvent) => { event.preventDefault(); setFilters({ ...draft }); };
  const clear = () => { setDraft(NO_FILTERS); setFilters(NO_FILTERS); };
  const filtered = hasFilters(filters);
  const sources = meta?.tabs?.[tab] ?? DEFAULT_SOURCES[tab];
  const files = meta?.files ?? [];
  const info = TABS.find(t => t.tab === tab)!;
  /** Filters set besides the text (the count on "Bộ lọc"). */
  const active = [filters.levels.length > 0, filters.source, filters.from, filters.to, reading].filter(Boolean).length;

  // ------------------------------------------------------------ filter controls (one row on desktop, a sheet on phones)

  const levelToggles = (
    <div className={cn('flex min-w-0 gap-1', !wide && 'flex-wrap gap-2')} role="group" aria-label="Mức">
      {LEVELS.map(level => {
        const Icon = LEVEL_ICON[level.level];
        const on = draft.levels.includes(level.level);
        return (
          <Button key={level.level} type="button" size={wide ? 'icon' : 'sm'} variant={on ? 'default' : 'outline'} aria-pressed={on}
            aria-label={wide ? level.label : undefined} title={wide ? level.label : undefined} className={cn(wide && 'size-8')}
            data-testid={`log-level-${level.level}`} onClick={() => toggleLevel(level.level)}>
            <Icon aria-hidden="true" />{!wide && level.label}
          </Button>
        );
      })}
    </div>
  );
  const fileSelect = tab === 'system' && (
    <div className={cn('grid min-w-0 gap-1.5', wide && 'w-44 shrink-0')}>
      <Label htmlFor="log-file" className={cn(wide && 'sr-only')}>Đọc từ</Label>
      <NativeSelect id="log-file" data-testid="log-file" value={reading} className={cn(wide && 'h-8')}
        onChange={event => { setFile(event.target.value); setFollow(false); }}>
        <option value="">Dòng gần đây (bộ nhớ)</option>
        {files.map(f => <option key={f.name} value={f.name}>{`Tệp ${f.name} (${formatSize(f.size)})`}</option>)}
      </NativeSelect>
    </div>
  );
  const sourceSelect = !reading && (
    <div className={cn('grid min-w-0 gap-1.5', wide && 'w-36 shrink-0')}>
      <Label htmlFor="log-source" className={cn(wide && 'sr-only')}>Nguồn</Label>
      <NativeSelect id="log-source" data-testid="log-source-filter" value={draft.source} className={cn(wide && 'h-8')}
        onChange={event => applyNow({ source: event.target.value })}>
        <option value="">{wide ? 'Mọi nguồn' : 'Tất cả'}</option>
        {sources.map(source => <option key={source} value={source}>{sourceLabel(source)}</option>)}
      </NativeSelect>
    </div>
  );
  const dateRange = !reading && (
    <div className={cn('grid min-w-0 grid-cols-2 gap-3', wide && 'flex shrink-0 items-center gap-1')} role="group" aria-label="Khoảng ngày">
      <div className="grid min-w-0 gap-1.5">
        <Label htmlFor="log-from" className={cn(wide && 'sr-only')}>Từ ngày</Label>
        <Input id="log-from" type="date" value={draft.from} max={draft.to || undefined} className={cn(wide && 'h-8 w-[8.5rem] px-2')}
          onChange={event => applyNow({ from: event.target.value })} />
      </div>
      {wide && <span aria-hidden="true" className="text-muted-foreground">–</span>}
      <div className="grid min-w-0 gap-1.5">
        <Label htmlFor="log-to" className={cn(wide && 'sr-only')}>Đến ngày</Label>
        <Input id="log-to" type="date" value={draft.to} min={draft.from || undefined} className={cn(wide && 'h-8 w-[8.5rem] px-2')}
          onChange={event => applyNow({ to: event.target.value })} />
      </div>
    </div>
  );
  const followSwitch = !reading ? (
    <Switch checked={follow} onCheckedChange={setFollow} data-testid="log-follow"
      className={cn(wide && 'min-h-8 w-auto shrink-0 gap-2 px-2.5 py-1')}>
      <span className="flex items-center gap-2 whitespace-nowrap">
        {follow && <span aria-hidden="true" className="size-2 shrink-0 animate-pulse rounded-full bg-success motion-reduce:animate-none" />}
        {wide ? (
          // Below 1440 px only "Trực tiếp" shows (one row of filters at 1280 px); the name stays "Theo dõi trực tiếp".
          <span><span className="sr-only min-[90rem]:not-sr-only">Theo dõi </span><span className="min-[90rem]:hidden">Trực tiếp</span><span className="hidden min-[90rem]:inline">trực tiếp</span></span>
        ) : 'Theo dõi trực tiếp'}
      </span>
    </Switch>
  ) : <p className="text-sm text-muted-foreground">Tệp log không theo dõi trực tiếp được; dòng cuối của tệp ở trên cùng.</p>;
  const csvButton = !reading && (
    <Button variant="outline" size={wide ? 'sm' : 'default'} className="shrink-0" data-testid="log-csv" onClick={() => { void exportCsv(); }} disabled={exporting}
      aria-label={wide ? 'Xuất CSV' : undefined} title="Xuất CSV đúng bộ lọc">
      <Download aria-hidden="true" />{exporting ? 'Đang xuất…' : wide ? 'CSV' : 'Xuất CSV'}
    </Button>
  );
  const searchBox = (
    <form className={cn('relative flex min-w-0 flex-1 items-center', wide && 'min-w-36')} onSubmit={submit} aria-label="Tìm trong nhật ký" role="search">
      <Label htmlFor="log-q" className="sr-only">Tìm theo chữ</Label>
      <Input id="log-q" data-testid="log-search" type="search" value={draft.q} maxLength={200} placeholder={wide ? 'Tìm…' : 'Tìm trong nhật ký'}
        className={cn('pe-10', wide && 'h-8')} onChange={event => setDraft({ ...draft, q: event.target.value })} />
      <Button type="submit" variant="ghost" size="icon" aria-label="Tìm" data-testid="log-apply"
        className={cn('absolute end-0 text-muted-foreground', wide && 'size-8')}>
        <Search aria-hidden="true" />
      </Button>
    </form>
  );
  const clearButton = (
    <Button type="button" variant="ghost" size={wide ? 'icon' : 'default'} className={cn(wide && 'size-8')} onClick={clear}
      disabled={!filtered && !hasFilters(draft)} aria-label={wide ? 'Xóa lọc' : undefined} title="Xóa lọc">
      {wide ? <X aria-hidden="true" /> : 'Xóa lọc'}
    </Button>
  );

  const filterBar = wide ? (
    <div ref={bar} className="sticky top-[var(--topbar-h)] z-20 -mx-1 flex min-w-0 flex-wrap items-center gap-1.5 border-b bg-background px-1 py-2" data-testid="log-filter-bar">
      {searchBox}
      {levelToggles}
      {fileSelect}
      {sourceSelect}
      {dateRange}
      {followSwitch}
      {csvButton}
      {clearButton}
    </div>
  ) : (
    <div className="flex min-w-0 items-center gap-2" data-testid="log-filter-bar">
      {searchBox}
      <Button type="button" variant="outline" className="shrink-0" aria-haspopup="dialog" aria-expanded={filtersOpen}
        data-testid="log-filters" onClick={() => setFiltersOpen(true)}>
        <SlidersHorizontal aria-hidden="true" />{active ? `Bộ lọc (${active})` : 'Bộ lọc'}
      </Button>
    </div>
  );

  // ------------------------------------------------------------ body

  let body;
  if (load.kind === 'loading') body = <ScreenState kind="loading" />;
  else if (load.kind === 'error') {
    body = load.error.code === 'FORBIDDEN' || load.error.code === 'UNAUTHENTICATED' ?
      <ScreenState kind="forbidden" title="Chỉ chủ xem được Nhật ký" hint="Phiên đăng nhập không có quyền đọc nhật ký." /> :
      load.error.code === 'NETWORK' ? <ScreenState kind="disconnected" hint="Chưa tải được nhật ký. Thử lại khi có kết nối." /> :
        <ScreenState kind="empty" title="Không tải được nhật ký" hint={load.error.userMessage} />;
  } else if (!load.items.length) {
    body = filtered ? <ScreenState kind="empty" title="Không có dòng nào khớp" hint="Thử bỏ bớt điều kiện lọc." /> :
      <ScreenState kind="empty" title="Chưa có dòng nhật ký" hint={follow ? 'Đang theo dõi: dòng mới sẽ hiện ở đây.' : 'Dòng mới sẽ hiện ở đây khi có.'} />;
  } else {
    const label = `Nhật ký ${info.label.toLowerCase()}, mới nhất trước`;
    body = (
      <>
        {wide ? (
          <div className="rounded-lg border bg-card" style={{ '--logs-bar-h': `${barHeight}px` } as CSSProperties}>
            <Table aria-label={label} data-testid="log-list" className="table-fixed"
              containerProps={{ className: 'overflow-visible' }}>
              <TableHeader className="[&_th]:sticky [&_th]:top-[calc(var(--topbar-h)+var(--logs-bar-h))] [&_th]:z-10 [&_th]:bg-muted [&_th]:shadow-[inset_0_-1px_0_var(--border)]">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-32 rounded-tl-lg">Thời gian</TableHead>
                  <TableHead className="w-28">Mức</TableHead>
                  <TableHead className="w-32">Nguồn</TableHead>
                  <TableHead>Nội dung</TableHead>
                  <TableHead className="hidden w-40 xl:table-cell">Thiết bị</TableHead>
                  <TableHead className="w-28 rounded-tr-lg">Kết quả</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {load.items.map(item => <LogTableRow key={item.id} item={item} fresh={fresh.has(item.id)} onOpen={() => setDetail(item)} />)}
              </TableBody>
            </Table>
          </div>
        ) : (
          <ol className="grid min-w-0 gap-1.5" aria-label={label} data-testid="log-list">
            {load.items.map(item => <LogCard key={item.id} item={item} fresh={fresh.has(item.id)} onOpen={() => setDetail(item)} />)}
          </ol>
        )}
        {load.nextCursor && (
          <Button className="justify-self-start" variant="outline" data-testid="log-more" onClick={() => { void more(); }} disabled={loadingMore}>
            {loadingMore ? 'Đang tải…' : 'Tải thêm'}
          </Button>
        )}
      </>
    );
  }

  return (
    <div className="grid min-w-0 gap-3">
      <Tabs value={tab} onValueChange={changeTab} className="gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <h2>Nhật ký</h2>
          <TabsList aria-label="Loại nhật ký" className="w-full md:w-fit">
            {TABS.map(t => <TabsTrigger key={t.tab} value={t.tab} data-testid={`log-tab-${t.slug}`}>{t.label}</TabsTrigger>)}
          </TabsList>
        </div>
        <TabsContent value={tab} className="grid min-w-0 gap-2">
          <p className="text-xs text-muted-foreground lg:truncate" title={info.hint}>{`${info.hint} Mới nhất trước; token, cookie, khóa và mật khẩu đã được ẩn.`}</p>
          {filterBar}
          {follow && !reading && (
            <p className="flex items-center gap-2 text-sm text-success" role="status" data-testid="log-following">
              <Radio aria-hidden="true" className="size-4" />Đang theo dõi: dòng mới hiện ở đầu danh sách.
            </p>
          )}
          {body}
        </TabsContent>
      </Tabs>

      {!wide && (
        <Sheet open={filtersOpen} onOpenChange={setFiltersOpen} side="bottom" title="Bộ lọc" data-testid="log-filters-sheet"
          description="Áp dụng ngay khi chọn."
          footer={<>{clearButton}<Button type="button" onClick={() => setFiltersOpen(false)} data-testid="log-filters-done">Xong</Button></>}>
          <div className="grid min-w-0 gap-1.5">
            <span className="text-sm font-medium">Mức</span>
            {levelToggles}
          </div>
          {fileSelect}
          {sourceSelect}
          {dateRange}
          {followSwitch}
          {csvButton}
        </Sheet>
      )}
      <Sheet open={!!detail} onOpenChange={open => { if (!open) setDetail(null); }} side={wide ? 'right' : 'bottom'}
        title="Chi tiết dòng nhật ký" data-testid="log-detail-sheet">
        {detail && <LogDetail item={detail} />}
      </Sheet>
    </div>
  );
}
