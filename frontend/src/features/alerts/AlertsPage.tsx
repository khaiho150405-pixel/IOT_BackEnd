import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, Droplets, Thermometer, Workflow, WifiOff } from 'lucide-react';
import { ApiError } from '../../api/errors';
import { useDevices, useHttp, useServices } from '../../api/services';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '../../components/ui/card';
import { Label } from '../../components/ui/label';
import { NativeSelect } from '../../components/ui/native-select';
import { ScreenState, StatusBadge, formatDateTime, useToast } from '../../ui';
import type { AlertItem, AlertsPage as Page } from './format';
import { KIND_LABELS, closeText, durationText, limitsText, valueText } from './format';

type Load =
  | { kind: 'loading' }
  | { kind: 'error'; error: ApiError }
  | { kind: 'ready'; page: Page; items: AlertItem[]; deviceId: string };

const asApiError = (error: unknown) => (error instanceof ApiError ? error : new ApiError('UNKNOWN', String(error)));

/** Ticks once a minute so "đã kéo dài" stays right. */
function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const TYPE_ICONS = {
  temperature_high: Thermometer,
  temperature_low: Thermometer,
  humidity_high: Droplets,
  humidity_low: Droplets,
  offline: WifiOff,
  rule: Workflow,
};

function AlertKindBadge({ kind }: { kind: AlertItem['kind'] }) {
  const Icon = TYPE_ICONS[kind];
  return (
    <Badge variant={kind === 'rule' ? 'secondary' : kind === 'offline' ? 'destructive' : 'warning'}>
      <Icon aria-hidden="true" strokeWidth={1.75} />
      {KIND_LABELS[kind]}
    </Badge>
  );
}

function ActiveAlert({ alert, now }: { alert: AlertItem; now: number }) {
  return (
    <li data-testid={`alert-active-${alert.id}`} data-kind={alert.kind} className="min-w-0">
      <Card className="h-full gap-3">
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <AlertKindBadge kind={alert.kind} />
            <StatusBadge kind={alert.kind === 'offline' ? 'offline' : 'unconfirmed'} label="Đang xảy ra" />
          </div>
        </CardHeader>
        <CardContent className="grid gap-1 tabular-nums">
          {alert.value !== null && <p>Giá trị lúc báo <strong>{valueText(alert)}</strong></p>}
          <p className="text-sm text-muted-foreground">
            Từ <time dateTime={alert.openedAt}>{formatDateTime(alert.openedAt)}</time>, đã kéo dài {durationText(alert.openedAt, now)}.
          </p>
        </CardContent>
      </Card>
    </li>
  );
}

function HistoryItem({ alert }: { alert: AlertItem }) {
  const open = alert.state === 'open';
  const ruleNotice = alert.kind === 'rule';
  return (
    <li className="grid gap-2 py-3 first:pt-0 last:pb-0" data-testid={`alert-item-${alert.id}`} data-state={alert.state} data-kind={alert.kind}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <AlertKindBadge kind={alert.kind} />
          {!ruleNotice && <StatusBadge kind={open ? 'unconfirmed' : 'confirmed'} label={open ? 'Đang xảy ra' : 'Đã phục hồi'} />}
        </div>
        <time className="text-sm text-muted-foreground tabular-nums" dateTime={alert.openedAt}>{formatDateTime(alert.openedAt)}</time>
      </div>
      <div className="grid gap-1 text-sm tabular-nums">
        {ruleNotice && <p>{alert.message}</p>}
        {!ruleNotice && alert.value !== null && <p>Giá trị lúc báo <strong>{valueText(alert)}</strong></p>}
        {!ruleNotice && !open && alert.closedAt && (
          <p>{closeText(alert)} lúc <time dateTime={alert.closedAt}>{formatDateTime(alert.closedAt)}</time>.</p>
        )}
        <p className="text-muted-foreground">{alert.delivery === 'in_app' ? 'Đã ghi vào hộp cảnh báo trong ứng dụng.' : 'Chưa gửi thông báo.'}</p>
      </div>
    </li>
  );
}

/** Cảnh báo: what is happening now, what recovered, and the whole history (in-app box, package CB). */
export function AlertsPage() {
  const http = useHttp();
  const toast = useToast();
  const { live } = useServices();
  const { devices } = useDevices();
  const now = useMinute();
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [loadingMore, setLoadingMore] = useState(false);
  const selected = deviceId && devices?.some(d => d.id === deviceId) ? deviceId : devices?.[0]?.id ?? null;
  const base = selected ? `/api/devices/${encodeURIComponent(selected)}/alerts` : null;

  const fetchFirst = useCallback(async (signal?: AbortSignal) => {
    if (!base || !selected) return;
    try {
      const page = await http.get<Page>(base, { signal });
      if (!signal?.aborted) setLoad({ kind: 'ready', page, items: page.items, deviceId: selected });
    } catch (error) {
      if (!signal?.aborted) setLoad(previous => previous.kind === 'ready' && (error as ApiError).code === 'NETWORK' ? previous :
        { kind: 'error', error: asApiError(error) });
    }
  }, [base, http, selected]);

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ kind: 'loading' });
    void fetchFirst(controller.signal);
    // Live: a new or closed alert reloads the box; missed events after a reconnect too.
    const offEvent = live.onEvent(event => {
      if ((event.type !== 'alert.opened' && event.type !== 'alert.closed') || (event.deviceId && event.deviceId !== selected)) return;
      if (event.type === 'alert.opened') toast.push('warn', 'Có cảnh báo mới.');
      void fetchFirst(controller.signal);
    });
    const offReset = live.onReset(() => { void fetchFirst(controller.signal); });
    return () => { controller.abort(); offEvent(); offReset(); };
  }, [fetchFirst, live, selected, toast]);

  const more = async () => {
    if (load.kind !== 'ready' || !load.page.nextCursor || !base || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await http.get<Page>(`${base}?cursor=${encodeURIComponent(load.page.nextCursor)}`);
      setLoad(previous => previous.kind === 'ready' ? {
        ...previous, page: { ...previous.page, nextCursor: page.nextCursor },
        items: [...previous.items, ...page.items.filter(item => !previous.items.some(old => old.id === item.id))],
      } : previous);
    } catch (error) {
      toast.push('err', asApiError(error).userMessage);
    } finally {
      setLoadingMore(false);
    }
  };

  let body;
  const stale = load.kind === 'ready' && load.deviceId !== selected;
  if (devices === null || ((load.kind === 'loading' || stale) && selected)) body = <ScreenState kind="loading" />;
  else if (!selected) body = <ScreenState kind="empty" title="Chưa có thiết bị" hint="Bật ESP32 để theo dõi cảnh báo." />;
  else if (load.kind === 'error') {
    body = load.error.code === 'FORBIDDEN' ? <ScreenState kind="forbidden" hint="Tài khoản này không được xem cảnh báo." /> :
      load.error.code === 'NETWORK' ? <ScreenState kind="disconnected" hint="Chưa tải được cảnh báo. Trang tự tải lại khi có kết nối." /> :
        <ScreenState kind="empty" title="Không tải được cảnh báo" hint={load.error.userMessage} />;
  } else if (load.kind === 'ready') {
    const { page, items } = load;
    body = (
      <>
        <section className="grid gap-3" aria-labelledby="alerts-now">
          <h3 id="alerts-now">Đang xảy ra</h3>
          {page.active.length ? (
            <ul className="grid gap-4 sm:grid-cols-2" role="list" data-testid="alerts-active">
              {page.active.map(alert => <ActiveAlert key={alert.id} alert={alert} now={now} />)}
            </ul>
          ) : (
            <Card data-testid="alerts-none">
              <CardContent>
                <StatusBadge kind="confirmed" className="max-w-full whitespace-normal" label="Không có cảnh báo nào đang xảy ra" />
              </CardContent>
            </Card>
          )}
        </section>
        <section aria-labelledby="alerts-history">
          <Card>
            <CardHeader>
              <CardTitle><h3 id="alerts-history">Lịch sử</h3></CardTitle>
            </CardHeader>
            <CardContent>
              {items.length ? (
                <ol className="list-none divide-y divide-border" role="list" data-testid="alerts-history">
                  {items.map(alert => <HistoryItem key={alert.id} alert={alert} />)}
                </ol>
              ) : <p className="text-sm text-muted-foreground">Chưa có cảnh báo nào.</p>}
            </CardContent>
            {page.nextCursor && (
              <CardFooter>
                <Button type="button" variant="outline" data-testid="alerts-more" onClick={() => { void more(); }} disabled={loadingMore}>
                  <ArrowDown aria-hidden="true" strokeWidth={1.75} />
                  {loadingMore ? 'Đang tải…' : 'Xem cảnh báo cũ hơn'}
                </Button>
              </CardFooter>
            )}
          </Card>
        </section>
        <p className="text-sm text-muted-foreground tabular-nums" data-testid="alerts-limits">{limitsText(page.settings)}</p>
      </>
    );
  }

  return (
    <div className="grid min-w-0 gap-4">
      <h2 className="text-xl font-semibold tracking-tight md:text-2xl">Cảnh báo</h2>
      {devices && devices.length > 1 && (
        <Card>
          <CardContent className="grid min-w-0 gap-2 sm:max-w-sm">
            <Label htmlFor="alerts-device">Thiết bị</Label>
            <NativeSelect id="alerts-device" value={selected ?? ''} onChange={event => setDeviceId(event.target.value)}>
              {devices.map(device => <option key={device.id} value={device.id}>{device.name}</option>)}
            </NativeSelect>
          </CardContent>
        </Card>
      )}
      {body}
    </div>
  );
}
