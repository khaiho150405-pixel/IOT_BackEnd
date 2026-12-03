import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Search } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/errors';
import { useDevices, useHttp, useServices } from '../../api/services';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { NativeSelect } from '../../components/ui/native-select';
import { ScreenState, StatusBadge, formatDateTime } from '../../ui';
import type { ConversationItem, ConversationPage, Filters } from './format';
import { INTENT_LABELS, NO_FILTERS, SOURCE_LABELS, filterQuery, intentLabel, outcomeOf, providerLabel, sourceLabel, stages } from './format';

type Load =
  | { kind: 'loading' }
  | { kind: 'error'; error: ApiError }
  | { kind: 'ready'; items: ConversationItem[]; nextCursor: string | null };

const asApiError = (error: unknown) => (error instanceof ApiError ? error : new ApiError('UNKNOWN', String(error)));

function Turn({ item, highlighted }: { item: ConversationItem; highlighted: boolean }) {
  const outcome = outcomeOf(item.outcome);
  return (
    <li className="min-w-0 rounded-xl data-highlighted:ring-2 data-highlighted:ring-ring" data-testid={`chat-item-${item.id}`} data-highlighted={highlighted || undefined}
      tabIndex={highlighted ? -1 : undefined} aria-current={highlighted ? 'true' : undefined}>
      <Card className="py-4">
        <CardContent className="grid gap-3 px-4 md:px-5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <time className="text-sm font-semibold tabular-nums" dateTime={item.at}>{formatDateTime(item.at)}</time>
            <Badge variant="outline" data-testid="chat-source">{sourceLabel(item.source)}</Badge>
            <Badge variant="outline" className="max-w-full whitespace-normal" data-testid="chat-intent">{intentLabel(item.intent)}</Badge>
            <StatusBadge kind={outcome.kind} label={outcome.label} />
          </div>
          <div className="grid gap-1">
            <p><span className="text-muted-foreground">{item.source === 'keyboard' ? 'Gõ:' : 'Nghe:'}</span> {item.transcript || '—'}</p>
            <p><span className="text-muted-foreground">Trợ lý:</span> {item.reply ? <strong>{item.reply}</strong> :
              <span className="text-muted-foreground">(không có câu trả lời)</span>}</p>
            <p className="text-sm text-muted-foreground">{`Trả lời bởi: ${providerLabel(item.provider)}`}</p>
          </div>
          <dl className="grid grid-cols-3 gap-x-2 gap-y-2 border-t pt-3 md:grid-cols-5" aria-label="Độ trễ từng khâu">
            {stages(item).map(stage => (
              <div key={stage.key} data-stage={stage.key} className="grid min-w-0 content-start gap-1">
                <dt className="text-xs text-muted-foreground">{stage.label}</dt>
                <dd><Badge variant="secondary" className="max-w-full rounded-md px-1.5 text-left whitespace-normal tabular-nums">{stage.value}</Badge></dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </li>
  );
}

/** Hội thoại: every saved turn, newest first, with search, filters and per-stage latency. */
export function ConversationsPage() {
  const http = useHttp();
  const { live } = useServices();
  const { devices } = useDevices();
  const [params] = useSearchParams();
  const highlight = params.get('luot');
  const [deviceId, setDeviceId] = useState<string | null>(params.get('thiet-bi'));
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [loadingMore, setLoadingMore] = useState(false);
  const scrolled = useRef<string | null>(null);
  const selected = deviceId && devices?.some(d => d.id === deviceId) ? deviceId : devices?.[0]?.id ?? null;

  const path = useCallback((cursor?: string | null) =>
    `/api/devices/${encodeURIComponent(selected ?? '')}/conversations?${filterQuery(filters, cursor)}`, [filters, selected]);

  const fetchFirst = useCallback(async (signal?: AbortSignal) => {
    if (!selected) return;
    try {
      const page = await http.get<ConversationPage>(path(), { signal });
      if (!signal?.aborted) setLoad({ kind: 'ready', items: page.items, nextCursor: page.nextCursor });
    } catch (error) {
      if (!signal?.aborted) setLoad(previous => previous.kind === 'ready' && (error as ApiError).code === 'NETWORK' ? previous :
        { kind: 'error', error: asApiError(error) });
    }
  }, [http, path, selected]);

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ kind: 'loading' });
    void fetchFirst(controller.signal);
    // A new turn, or events missed while the socket was down, reloads the first page.
    const offEvent = live.onEvent(event => {
      if (event.type === 'conversation.created' && (!event.deviceId || event.deviceId === selected)) void fetchFirst(controller.signal);
    });
    const offReset = live.onReset(() => { void fetchFirst(controller.signal); });
    return () => { controller.abort(); offEvent(); offReset(); };
  }, [fetchFirst, live, selected]);

  // Opened from the typed-command box (?luot=<id>): bring that turn into view once.
  useEffect(() => {
    if (!highlight || load.kind !== 'ready' || scrolled.current === highlight) return;
    const element = document.querySelector<HTMLElement>(`[data-testid="chat-item-${CSS.escape(highlight)}"]`);
    if (!element) return;
    scrolled.current = highlight;
    element.scrollIntoView?.({ block: 'center' });
    element.focus({ preventScroll: true });
  }, [highlight, load]);

  const more = async () => {
    if (load.kind !== 'ready' || !load.nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await http.get<ConversationPage>(path(load.nextCursor));
      setLoad(previous => previous.kind === 'ready' ? {
        kind: 'ready', nextCursor: page.nextCursor,
        items: [...previous.items, ...page.items.filter(item => !previous.items.some(old => old.id === item.id))],
      } : previous);
    } catch (error) {
      setLoad({ kind: 'error', error: asApiError(error) });
    } finally {
      setLoadingMore(false);
    }
  };

  const apply = (event: FormEvent) => {
    event.preventDefault();
    setFilters({ ...draft });
  };
  const clear = () => { setDraft(NO_FILTERS); setFilters(NO_FILTERS); };
  const filtered = Object.values(filters).some(Boolean);

  let body;
  if (devices === null || (load.kind === 'loading' && selected)) body = <ScreenState kind="loading" />;
  else if (!selected) body = <ScreenState kind="empty" title="Chưa có thiết bị" hint="Bật ESP32 để trò chuyện với trợ lý." />;
  else if (load.kind === 'error') {
    body = load.error.code === 'FORBIDDEN' ? <ScreenState kind="forbidden" hint="Tài khoản này không được đọc hội thoại." /> :
      load.error.code === 'NETWORK' ? <ScreenState kind="disconnected" hint="Chưa tải được hội thoại. Trang tự tải lại khi có kết nối." /> :
        <ScreenState kind="empty" title="Không tải được hội thoại" hint={load.error.userMessage} />;
  } else if (load.kind === 'ready' && !load.items.length) {
    body = filtered ? <ScreenState kind="empty" title="Không có lượt nào khớp" hint="Thử bỏ bớt điều kiện lọc." /> :
      <ScreenState kind="empty" title="Chưa có lượt hội thoại" hint="Nói với trợ lý qua mic ESP32 hoặc gõ lệnh ở màn Phòng." />;
  } else if (load.kind === 'ready') {
    const missing = highlight && !load.items.some(item => item.id === highlight);
    body = (
      <>
        {missing && <p className="text-sm text-muted-foreground" data-testid="chat-missing">Lượt bạn mở không có trong danh sách đang xem (bị bộ lọc ẩn hoặc nằm ở trang sau).</p>}
        <ol className="grid gap-3" aria-label="Các lượt hội thoại, mới nhất trước">
          {load.items.map(item => <Turn key={item.id} item={item} highlighted={item.id === highlight} />)}
        </ol>
        {load.nextCursor && (
          <Button className="justify-self-start" variant="outline" data-testid="chat-more" onClick={() => { void more(); }} disabled={loadingMore}>
            {loadingMore ? 'Đang tải…' : 'Xem lượt cũ hơn'}
          </Button>
        )}
      </>
    );
  }

  return (
    <div className="grid min-w-0 gap-4">
      <h2>Hội thoại</h2>
      <Card className="py-4">
        <CardContent className="min-w-0 px-4 md:px-5">
          <form className="grid min-w-0 gap-3" onSubmit={apply} aria-label="Tìm và lọc hội thoại">
            {devices && devices.length > 1 && (
              <div className="grid min-w-0 gap-1.5 md:max-w-xs">
                <Label htmlFor="chat-device">Thiết bị</Label>
                <NativeSelect id="chat-device" value={selected ?? ''} onChange={event => setDeviceId(event.target.value)}>
                  {devices.map(device => <option key={device.id} value={device.id}>{device.name}</option>)}
                </NativeSelect>
              </div>
            )}
            <div className="flex min-w-0 items-center gap-2">
              <Label htmlFor="chat-q" className="sr-only">Tìm theo chữ</Label>
              <Input id="chat-q" data-testid="chat-search" type="search" value={draft.q} maxLength={200}
                placeholder="Tìm nội dung" onChange={event => setDraft({ ...draft, q: event.target.value })} />
              <Button type="submit" data-testid="chat-apply"><Search aria-hidden="true" />Tìm</Button>
              <Button type="button" variant="ghost" className="px-2.5" onClick={clear}
                disabled={!filtered && !Object.values(draft).some(Boolean)}>Xóa lọc</Button>
            </div>
            <div className="-mx-1 flex min-w-0 gap-2 overflow-x-auto rounded-md px-1 py-1 md:grid md:grid-cols-4"
              data-testid="chat-filters" role="group" aria-label="Ý định, nguồn và khoảng ngày" tabIndex={0}>
              <div className="grid w-32 shrink-0 gap-1.5 md:w-auto">
                <Label htmlFor="chat-intent">Ý định</Label>
                <NativeSelect id="chat-intent" value={draft.intent} onChange={event => setDraft({ ...draft, intent: event.target.value })}>
                  <option value="">Tất cả</option>
                  {Object.entries(INTENT_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </NativeSelect>
              </div>
              <div className="grid w-32 shrink-0 gap-1.5 md:w-auto">
                <Label htmlFor="chat-source">Nguồn</Label>
                <NativeSelect id="chat-source" value={draft.source}
                  onChange={event => setDraft({ ...draft, source: event.target.value as Filters['source'] })}>
                  <option value="">Tất cả</option>
                  {Object.entries(SOURCE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </NativeSelect>
              </div>
              <div className="grid w-36 shrink-0 gap-1.5 md:w-auto">
                <Label htmlFor="chat-from">Từ ngày</Label>
                <Input id="chat-from" type="date" value={draft.from} max={draft.to || undefined}
                  onChange={event => setDraft({ ...draft, from: event.target.value })} />
              </div>
              <div className="grid w-36 shrink-0 gap-1.5 md:w-auto">
                <Label htmlFor="chat-to">Đến ngày</Label>
                <Input id="chat-to" type="date" value={draft.to} min={draft.from || undefined}
                  onChange={event => setDraft({ ...draft, to: event.target.value })} />
              </div>
            </div>
          </form>
        </CardContent>
      </Card>
      <p className="text-sm text-muted-foreground">Mới nhất trước. Một số khâu chạy song song nên không cộng dồn độ trễ.</p>
      {body}
    </div>
  );
}
