import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CircleAlert, CircleX, Download, Info, Lock, Radio, Search, SlidersHorizontal, TriangleAlert } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/errors';
import { useHttp, useServices, useSession } from '../../api/services';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { NativeSelect } from '../../components/ui/native-select';
import { Switch } from '../../components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { cn } from '../../lib/utils';
import { ScreenState, formatDateTime, useToast } from '../../ui';
import type { Filters, LogFilePage, LogItem, LogLevel, LogsMeta, LogsPage as Page, LogTab } from './format';
import {
  DEFAULT_SOURCES, LEVELS, NO_FILTERS, TABS, append, csvFileName, fileQuery, formatSize, hasFilters, levelInfo, logsQuery, prepend,
  resultLabel, slugOf, sourceLabel, tabFromSlug,
} from './format';

type Load =
  | { kind: 'loading' }
  | { kind: 'error'; error: ApiError }
  | { kind: 'ready'; items: LogItem[]; nextCursor: string | null };

const asApiError = (error: unknown) => (error instanceof ApiError ? error : new ApiError('UNKNOWN', String(error)));
const LEVEL_ICON: Record<LogLevel, LucideIcon> = { info: Info, warn: TriangleAlert, error: CircleX };
/** A message longer than this (or on several lines) shows its first line; the rest opens under "Xem đầy đủ". */
const SHORT_MESSAGE = 180;

function LogRow({ item, fresh }: { item: LogItem; fresh: boolean }) {
  const level = levelInfo(item.level);
  const Icon = LEVEL_ICON[item.level] ?? CircleAlert;
  const [head = '', ...rest] = item.message.split('\n');
  const long = rest.length > 0 || head.length > SHORT_MESSAGE;
  const result = resultLabel(item);
  return (
    <li className="min-w-0 rounded-lg border bg-card px-3 py-2.5 data-fresh:ring-2 data-fresh:ring-ring md:px-4" data-testid="log-row"
      data-id={item.id} data-level={item.level} data-source={item.source} data-fresh={fresh || undefined}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <time className="text-sm font-semibold tabular-nums" dateTime={item.at}>{formatDateTime(item.at)}</time>
        <Badge variant={level.variant} data-testid="log-level"><Icon aria-hidden="true" />{level.label}</Badge>
        <Badge variant="outline" data-testid="log-source">{sourceLabel(item.source)}</Badge>
        {item.private && <Badge variant="secondary"><Lock aria-hidden="true" />Hội thoại, chỉ chủ xem</Badge>}
        {fresh && <Badge variant="success">Mới</Badge>}
      </div>
      <p className="mt-1 min-w-0 break-words [overflow-wrap:anywhere]" data-testid="log-message">
        {long ? `${head.slice(0, SHORT_MESSAGE)}${head.length > SHORT_MESSAGE ? '…' : ''}` : item.message}
      </p>
      {(item.actor || item.deviceId || result) && (
        <p className="mt-0.5 min-w-0 text-sm break-words text-muted-foreground [overflow-wrap:anywhere]">
          {[item.actor && `Bởi ${item.actor}`, item.deviceId && `Thiết bị ${item.deviceId}`, result && `Kết quả: ${result}`].filter(Boolean).join(' · ')}
        </p>
      )}
      {(item.detail || long) && (
        <details className="group mt-1 min-w-0">
          <summary className="flex min-h-11 w-fit cursor-pointer items-center text-sm font-medium text-primary md:min-h-8">
            {long ? 'Xem đầy đủ' : 'Chi tiết'}
          </summary>
          <p className="min-w-0 rounded-md bg-muted px-3 py-2 font-mono text-xs whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
            {[long ? item.message : null, item.detail].filter(Boolean).join('\n\n')}
          </p>
        </details>
      )}
    </li>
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
  /** Phone: source, days and the file sit behind "Lọc thêm" so the first lines show on the first screen. */
  const [moreFilters, setMoreFilters] = useState(false);
  const followCursor = useRef<string | null>(null);
  const pulling = useRef(false);
  const generation = useRef(0);
  const reading = file && tab === 'system' ? file : '';

  useEffect(() => {
    const controller = new AbortController();
    http.get<LogsMeta>('/api/logs/meta', { signal: controller.signal }).then(setMeta, () => undefined);
    return () => controller.abort();
  }, [http]);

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
  const advanced = [filters.source, filters.from, filters.to, reading].filter(Boolean).length;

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
    body = (
      <>
        <ol className="grid min-w-0 gap-2" aria-label={`Nhật ký ${info.label.toLowerCase()}, mới nhất trước`} data-testid="log-list">
          {load.items.map(item => <LogRow key={item.id} item={item} fresh={fresh.has(item.id)} />)}
        </ol>
        {load.nextCursor && (
          <Button className="justify-self-start" variant="outline" data-testid="log-more" onClick={() => { void more(); }} disabled={loadingMore}>
            {loadingMore ? 'Đang tải…' : 'Tải thêm'}
          </Button>
        )}
      </>
    );
  }

  return (
    <div className="grid min-w-0 gap-4">
      <h2>Nhật ký</h2>
      <Tabs value={tab} onValueChange={changeTab}>
        <TabsList aria-label="Loại nhật ký" className="w-full md:w-fit">
          {TABS.map(t => <TabsTrigger key={t.tab} value={t.tab} data-testid={`log-tab-${t.slug}`}>{t.label}</TabsTrigger>)}
        </TabsList>
        <TabsContent value={tab} className="grid min-w-0 gap-4">
          <p className="text-sm text-muted-foreground">{`${info.hint} Mới nhất trước; token, cookie, khóa và mật khẩu đã được ẩn.`}</p>
          <Card className="py-4">
            <CardContent className="grid min-w-0 gap-3 px-4 md:px-5">
              <form className="grid min-w-0 gap-3" onSubmit={submit} aria-label="Tìm và lọc nhật ký">
                <div className="flex min-w-0 items-center gap-2">
                  <Label htmlFor="log-q" className="sr-only">Tìm theo chữ</Label>
                  <Input id="log-q" data-testid="log-search" type="search" value={draft.q} maxLength={200} placeholder="Tìm trong nhật ký"
                    onChange={event => setDraft({ ...draft, q: event.target.value })} />
                  <Button type="submit" data-testid="log-apply"><Search aria-hidden="true" />Tìm</Button>
                  <Button type="button" variant="ghost" className="px-2.5" onClick={clear} disabled={!filtered && !hasFilters(draft)}>Xóa lọc</Button>
                </div>
                <div className="grid min-w-0 gap-1.5">
                  <span className="text-sm font-medium" id="log-levels">Mức</span>
                  <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-labelledby="log-levels">
                    {LEVELS.map(level => {
                      const Icon = LEVEL_ICON[level.level];
                      const on = draft.levels.includes(level.level);
                      return (
                        <Button key={level.level} type="button" size="sm" variant={on ? 'default' : 'outline'} aria-pressed={on}
                          data-testid={`log-level-${level.level}`} onClick={() => toggleLevel(level.level)}>
                          <Icon aria-hidden="true" />{level.label}
                        </Button>
                      );
                    })}
                    <Button type="button" size="sm" variant="ghost" className="md:hidden" aria-expanded={moreFilters} aria-controls="log-more-filters"
                      data-testid="log-more-filters" onClick={() => setMoreFilters(open => !open)}>
                      <SlidersHorizontal aria-hidden="true" />{advanced ? `Lọc thêm (${advanced})` : 'Lọc thêm'}
                    </Button>
                  </div>
                </div>
                <div id="log-more-filters" className={cn('min-w-0 grid-cols-2 gap-3 md:grid md:grid-cols-4', moreFilters ? 'grid' : 'hidden')}>
                  {tab === 'system' && (
                    <div className="col-span-2 grid min-w-0 gap-1.5 md:col-span-1">
                      <Label htmlFor="log-file">Đọc từ</Label>
                      <NativeSelect id="log-file" data-testid="log-file" value={reading} onChange={event => { setFile(event.target.value); setFollow(false); }}>
                        <option value="">Dòng gần đây (bộ nhớ)</option>
                        {files.map(f => <option key={f.name} value={f.name}>{`Tệp ${f.name} (${formatSize(f.size)})`}</option>)}
                      </NativeSelect>
                    </div>
                  )}
                  {!reading && (
                    <div className="col-span-2 grid min-w-0 gap-1.5 md:col-span-1">
                      <Label htmlFor="log-source">Nguồn</Label>
                      <NativeSelect id="log-source" data-testid="log-source-filter" value={draft.source} onChange={event => applyNow({ source: event.target.value })}>
                        <option value="">Tất cả</option>
                        {sources.map(source => <option key={source} value={source}>{sourceLabel(source)}</option>)}
                      </NativeSelect>
                    </div>
                  )}
                  {!reading && (
                    <>
                      <div className="grid min-w-0 gap-1.5">
                        <Label htmlFor="log-from">Từ ngày</Label>
                        <Input id="log-from" type="date" value={draft.from} max={draft.to || undefined} onChange={event => applyNow({ from: event.target.value })} />
                      </div>
                      <div className="grid min-w-0 gap-1.5">
                        <Label htmlFor="log-to">Đến ngày</Label>
                        <Input id="log-to" type="date" value={draft.to} min={draft.from || undefined} onChange={event => applyNow({ to: event.target.value })} />
                      </div>
                    </>
                  )}
                </div>
              </form>
              <div className="flex min-w-0 flex-wrap items-center gap-2 border-t pt-3 md:justify-between">
                {!reading ? (
                  <Switch checked={follow} onCheckedChange={setFollow} data-testid="log-follow" className="min-w-0 flex-1 basis-56 md:w-auto md:min-w-64 md:flex-none">
                    <span className="flex items-center gap-2">
                      {follow && <span aria-hidden="true" className="size-2 shrink-0 animate-pulse rounded-full bg-success motion-reduce:animate-none" />}
                      Theo dõi trực tiếp
                    </span>
                  </Switch>
                ) : <p className="text-sm text-muted-foreground">Tệp log không theo dõi trực tiếp được; dòng cuối của tệp ở trên cùng.</p>}
                {!reading && (
                  <Button variant="outline" className="shrink-0" data-testid="log-csv" onClick={() => { void exportCsv(); }} disabled={exporting}>
                    <Download aria-hidden="true" />{exporting ? 'Đang xuất…' : 'Xuất CSV'}
                  </Button>
                )}
              </div>
              {follow && !reading && (
                <p className="flex items-center gap-2 text-sm text-success" role="status" data-testid="log-following">
                  <Radio aria-hidden="true" className="size-4" />Đang theo dõi: dòng mới hiện ở đầu danh sách.
                </p>
              )}
            </CardContent>
          </Card>
          {body}
        </TabsContent>
      </Tabs>
    </div>
  );
}
