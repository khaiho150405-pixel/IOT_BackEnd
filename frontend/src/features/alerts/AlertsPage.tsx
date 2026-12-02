import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../../api/errors';
import { useDevices, useHttp, useServices } from '../../api/services';
import { Button, ScreenState, StatusBadge, formatDateTime, useToast } from '../../ui';
import type { AlertItem, AlertsPage as Page } from './format';
import { KIND_LABELS, closeText, durationText, limitsText, valueText } from './format';
import './alerts.css';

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

function ActiveAlert({ alert, now }: { alert: AlertItem; now: number }) {
  return (
    <li className="card stack alert-card" data-testid={`alert-active-${alert.id}`} data-kind={alert.kind}>
      <div className="row alert-head">
        <StatusBadge kind={alert.kind === 'offline' ? 'offline' : 'unconfirmed'} label="Đang xảy ra" />
        <strong>{KIND_LABELS[alert.kind]}</strong>
      </div>
      {alert.value !== null && <p>{valueText(alert)}</p>}
      <p className="muted">{`Từ ${formatDateTime(alert.openedAt)}, đã kéo dài ${durationText(alert.openedAt, now)}.`}</p>
    </li>
  );
}

function HistoryItem({ alert }: { alert: AlertItem }) {
  const open = alert.state === 'open';
  if (alert.kind === 'rule') {
    // A one-off notice from a rule (package LU): nothing to recover from.
    return (
      <li className="alert-row" data-testid={`alert-item-${alert.id}`} data-state={alert.state} data-kind={alert.kind}>
        <div className="row alert-head">
          <time dateTime={alert.openedAt}>{formatDateTime(alert.openedAt)}</time>
          <strong>{KIND_LABELS.rule}</strong>
        </div>
        <p>{alert.message}</p>
        <p className="muted">{alert.delivery === 'in_app' ? 'Đã ghi vào hộp cảnh báo trong app.' : 'Chưa gửi thông báo.'}</p>
      </li>
    );
  }
  return (
    <li className="alert-row" data-testid={`alert-item-${alert.id}`} data-state={alert.state} data-kind={alert.kind}>
      <div className="row alert-head">
        <time dateTime={alert.openedAt}>{formatDateTime(alert.openedAt)}</time>
        <strong>{KIND_LABELS[alert.kind]}</strong>
        <StatusBadge kind={open ? 'unconfirmed' : 'confirmed'} label={open ? 'Đang xảy ra' : 'Đã phục hồi'} />
      </div>
      {alert.value !== null && <p>{valueText(alert)}</p>}
      {!open && alert.closedAt && (
        <p className="muted">{`${closeText(alert)} lúc ${formatDateTime(alert.closedAt)}.`}</p>
      )}
      <p className="muted">{alert.delivery === 'in_app' ? 'Đã ghi vào hộp cảnh báo trong app.' : 'Chưa gửi thông báo.'}</p>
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
        <section className="stack" aria-labelledby="alerts-now">
          <h3 id="alerts-now">Đang xảy ra</h3>
          {page.active.length ? (
            <ul className="stack alert-list" data-testid="alerts-active">
              {page.active.map(alert => <ActiveAlert key={alert.id} alert={alert} now={now} />)}
            </ul>
          ) : (
            <p className="card" data-testid="alerts-none"><StatusBadge kind="confirmed" label="Không có cảnh báo nào đang xảy ra" /></p>
          )}
        </section>
        <section className="card stack" aria-labelledby="alerts-history">
          <h3 id="alerts-history">Lịch sử</h3>
          {items.length ? (
            <ol className="alert-list alert-history" data-testid="alerts-history">
              {items.map(alert => <HistoryItem key={alert.id} alert={alert} />)}
            </ol>
          ) : <p className="muted">Chưa có cảnh báo nào.</p>}
          {page.nextCursor && (
            <Button data-testid="alerts-more" onClick={() => { void more(); }} disabled={loadingMore}>
              {loadingMore ? 'Đang tải…' : 'Xem cảnh báo cũ hơn'}
            </Button>
          )}
        </section>
        <p className="muted" data-testid="alerts-limits">{limitsText(page.settings)}</p>
      </>
    );
  }

  return (
    <div className="stack">
      <h2>Cảnh báo</h2>
      {devices && devices.length > 1 && (
        <div className="card field">
          <label htmlFor="alerts-device">Thiết bị</label>
          <select id="alerts-device" className="input" value={selected ?? ''} onChange={event => setDeviceId(event.target.value)}>
            {devices.map(device => <option key={device.id} value={device.id}>{device.name}</option>)}
          </select>
        </div>
      )}
      {body}
    </div>
  );
}
