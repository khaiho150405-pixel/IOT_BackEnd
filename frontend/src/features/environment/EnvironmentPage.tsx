import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../../api/errors';
import { useDevices, useHttp } from '../../api/services';
import { Button, ScreenState, formatDateTime, formatNumber, useToast } from '../../ui';
import { Chart } from './Chart';
import type { HistoryResponse, Quantity, RangeKey } from './series';
import { QUANTITY, RANGES, csvFileName, innerGapCount, summarize } from './series';
import './environment.css';

const REFRESH_MS = 60_000;

type Load =
  | { kind: 'loading' }
  | { kind: 'error'; error: ApiError }
  | { kind: 'ready'; data: HistoryResponse; from: number; to: number; key: string };

function SummaryRow({ data, quantity }: { data: HistoryResponse; quantity: Quantity }) {
  const s = summarize(data.points, quantity);
  const q = QUANTITY[quantity];
  if (!s) return null;
  return (
    <dl className="metrics env-summary">
      <div className="metric"><dt>Trung bình</dt><dd>{formatNumber(s.average, q.unit, q.digits)}</dd></div>
      <div className="metric"><dt>Thấp nhất – cao nhất</dt><dd>{`${formatNumber(s.min, '', q.digits).trim()} – ${formatNumber(s.max, q.unit, q.digits)}`}</dd></div>
    </dl>
  );
}

/** Môi trường: 24 h or 7 d of temperature and humidity, the same points as a table and as CSV. */
export function EnvironmentPage() {
  const http = useHttp();
  const toast = useToast();
  const { devices } = useDevices();
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [range, setRange] = useState<RangeKey>('24h');
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [exporting, setExporting] = useState(false);
  const selected = deviceId && devices?.some(d => d.id === deviceId) ? deviceId : devices?.[0]?.id ?? null;

  const fetchHistory = useCallback(async (signal?: AbortSignal) => {
    if (!selected) return;
    const to = Date.now();
    try {
      const data = await http.get<HistoryResponse>(`/api/devices/${encodeURIComponent(selected)}/history?range=${range}`, { signal });
      if (!signal?.aborted) setLoad({ kind: 'ready', data, from: to - RANGES[range].ms, to, key: `${selected}|${range}` });
    } catch (error) {
      if (!signal?.aborted) setLoad(previous => previous.kind === 'ready' && (error as ApiError).code === 'NETWORK' ? previous :
        { kind: 'error', error: error instanceof ApiError ? error : new ApiError('UNKNOWN', String(error)) });
    }
  }, [http, range, selected]);

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ kind: 'loading' });
    void fetchHistory(controller.signal);
    const timer = setInterval(() => { void fetchHistory(controller.signal); }, REFRESH_MS);
    return () => { controller.abort(); clearInterval(timer); };
  }, [fetchHistory]);

  const exportCsv = async () => {
    if (!selected || exporting) return;
    setExporting(true);
    try {
      const response = await http.fetchRaw(`/api/devices/${encodeURIComponent(selected)}/history.csv?range=${range}`);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = csvFileName(response.headers.get('Content-Disposition'), range);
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

  const info = RANGES[range];
  let body;
  // Right after a click on another range or device the old data is still in state: show it as loading, never under the new label.
  const stale = load.kind === 'ready' && load.key !== `${selected}|${range}`;
  if (devices === null || ((load.kind === 'loading' || stale) && selected)) body = <ScreenState kind="loading" />;
  else if (!selected) body = <ScreenState kind="empty" title="Chưa có thiết bị" hint="Bật ESP32 để có số đo môi trường." />;
  else if (load.kind === 'error') {
    body = load.error.code === 'FORBIDDEN' ? <ScreenState kind="forbidden" hint="Tài khoản này không được xem lịch sử thiết bị." /> :
      load.error.code === 'NETWORK' ? <ScreenState kind="disconnected" hint="Chưa tải được lịch sử. Trang sẽ tự thử lại." /> :
        <ScreenState kind="empty" title="Không tải được lịch sử" hint={load.error.userMessage} />;
  } else if (load.kind === 'ready' && !load.data.points.length) {
    body = <ScreenState kind="empty" title="Chưa có mẫu" hint={`Không có số đo nào trong ${info.label.toLowerCase()}.`} />;
  } else if (load.kind === 'ready') {
    const { data, from, to } = load;
    const limits = data.settings?.enabled === false ? undefined : data.settings;
    const holes = innerGapCount(data.points, data.bucketMinutes);
    body = (
      <>
        <p className="muted" data-testid="env-summary">
          {`${data.points.length} điểm, ${info.tick}`}{holes ? `, ${holes} khoảng trống không có mẫu (vùng gạch chéo)` : ''}.
          {' '}Đường: trung bình; dải mờ: thấp nhất – cao nhất; nét đứt: ngưỡng cảnh báo.
        </p>
        {(['temperature', 'humidity'] as const).map(quantity => (
          <section key={quantity} className="card" aria-labelledby={`env-${quantity}`}>
            <h3 id={`env-${quantity}`}>{`${QUANTITY[quantity].label} (${QUANTITY[quantity].unit})`}</h3>
            <Chart quantity={quantity} points={data.points} bucketMinutes={data.bucketMinutes} from={from} to={to} long={range === '7d'}
              limits={limits && (quantity === 'temperature' ? { low: limits.temperatureLow, high: limits.temperatureHigh } :
                { low: limits.humidityLow, high: limits.humidityHigh })} />
            <SummaryRow data={data} quantity={quantity} />
          </section>
        ))}
        <details className="card env-table">
          <summary>{`Bảng số (${data.points.length} điểm)`}</summary>
          <div className="env-table-scroll">
            <table data-testid="env-table">
              <caption className="sr-only">{`Nhiệt độ và độ ẩm, ${info.label.toLowerCase()}, ${info.tick}`}</caption>
              <thead>
                <tr><th scope="col">Thời điểm</th><th scope="col">Số mẫu</th><th scope="col">Nhiệt độ TB (min–max) °C</th><th scope="col">Độ ẩm TB (min–max) %</th></tr>
              </thead>
              <tbody>
                {data.points.map(p => (
                  <tr key={p.at} data-at={p.at}>
                    <td>{formatDateTime(p.at)}</td>
                    <td>{p.samples}</td>
                    <td>{`${formatNumber(p.temperature, '', 2).trim()} (${formatNumber(p.temperatureMin, '', 1).trim()}–${formatNumber(p.temperatureMax, '', 1).trim()})`}</td>
                    <td>{`${formatNumber(p.humidity, '', 2).trim()} (${formatNumber(p.humidityMin, '', 1).trim()}–${formatNumber(p.humidityMax, '', 1).trim()})`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </>
    );
  }

  return (
    <div className="stack">
      <h2>Môi trường</h2>
      <div className="card stack">
        {devices && devices.length > 1 && (
          <div className="field">
            <label htmlFor="env-device">Thiết bị</label>
            <select id="env-device" className="input" value={selected ?? ''} onChange={event => setDeviceId(event.target.value)}>
              {devices.map(device => <option key={device.id} value={device.id}>{device.name}</option>)}
            </select>
          </div>
        )}
        <div className="row" role="group" aria-label="Khoảng thời gian">
          {(['24h', '7d'] as const).map(key => (
            <Button key={key} data-testid={`range-${key}`} aria-pressed={range === key} variant={range === key ? 'primary' : 'secondary'}
              onClick={() => setRange(key)}>{RANGES[key].label}</Button>
          ))}
          <Button data-testid="csv-export" onClick={() => { void exportCsv(); }} disabled={!selected || load.kind !== 'ready' || stale || exporting}>
            {exporting ? 'Đang xuất…' : 'Xuất CSV'}
          </Button>
        </div>
        <p className="muted">{`Đang xem: ${info.label} tính tới bây giờ (không phải từ đầu ngày), ${info.tick}. CSV xuất đúng khoảng và độ chia này.`}</p>
      </div>
      {body}
    </div>
  );
}
