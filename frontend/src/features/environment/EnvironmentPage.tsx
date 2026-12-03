import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import { ApiError } from '../../api/errors';
import { useDevices, useHttp } from '../../api/services';
import { Button, buttonVariants } from '../../components/ui/button';
import { Card, CardContent, CardHeader } from '../../components/ui/card';
import { Label } from '../../components/ui/label';
import { NativeSelect } from '../../components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';
import { cn } from '../../lib/utils';
import { ScreenState, formatDateTime, formatNumber, useToast } from '../../ui';
import { Chart } from './Chart';
import type { HistoryResponse, Quantity, RangeKey } from './series';
import { QUANTITY, RANGES, csvFileName, innerGapCount, summarize } from './series';
import './environment.css';

const REFRESH_MS = 60_000;
const RANGE_BUTTONS = { '24h': '24 giờ', '7d': '7 ngày' } as const;

type Load =
  | { kind: 'loading' }
  | { kind: 'error'; error: ApiError }
  | { kind: 'ready'; data: HistoryResponse; from: number; to: number; key: string };

function SummaryRow({ data, quantity }: { data: HistoryResponse; quantity: Quantity }) {
  const s = summarize(data.points, quantity);
  const q = QUANTITY[quantity];
  if (!s) return null;
  const stats = [
    { label: 'Trung bình', value: formatNumber(s.average, q.unit, q.digits) },
    { label: 'Thấp nhất – cao nhất', value: `${formatNumber(s.min, '', q.digits).trim()} – ${formatNumber(s.max, q.unit, q.digits)}` },
  ];
  return (
    <dl className="grid grid-cols-2 gap-2" data-testid={`env-stats-${quantity}`}>
      {stats.map(stat => (
        <div key={stat.label} className="grid content-start gap-1 rounded-lg bg-muted p-2.5">
          <dt className="text-xs text-muted-foreground">{stat.label}</dt>
          <dd className="text-base leading-snug font-semibold tabular-nums">{stat.value}</dd>
        </div>
      ))}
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
        <p className="text-sm text-muted-foreground" data-testid="env-summary">
          {`${data.points.length} điểm, ${info.tick}`}{holes ? `, ${holes} khoảng trống không có mẫu (vùng gạch chéo)` : ''}.
          {' '}Đường liền là trung bình, dải mờ là khoảng thấp nhất – cao nhất và nét đứt là ngưỡng cảnh báo.
        </p>
        <div className="grid min-w-0 gap-4 md:grid-cols-2">
          {(['temperature', 'humidity'] as const).map(quantity => (
            <section key={quantity} className="min-w-0" aria-labelledby={`env-${quantity}`}>
              <Card className="h-full gap-3 py-4">
                <CardHeader className="px-4 md:px-5">
                  <h3 id={`env-${quantity}`}>{`${QUANTITY[quantity].label} (${QUANTITY[quantity].unit})`}</h3>
                </CardHeader>
                <CardContent className="grid gap-2 px-4 md:px-5">
                  <Chart quantity={quantity} points={data.points} bucketMinutes={data.bucketMinutes} from={from} to={to} long={range === '7d'}
                    limits={limits && (quantity === 'temperature' ? { low: limits.temperatureLow, high: limits.temperatureHigh } :
                      { low: limits.humidityLow, high: limits.humidityHigh })} />
                  <SummaryRow data={data} quantity={quantity} />
                </CardContent>
              </Card>
            </section>
          ))}
        </div>
        <Card className="min-w-0 gap-0 py-0">
          <details className="group">
            <summary data-slot="button" className={cn(
              buttonVariants({ variant: 'ghost' }),
              'w-full justify-between rounded-xl font-semibold has-[>svg]:px-4 md:has-[>svg]:px-5 [&::-webkit-details-marker]:hidden',
            )}>
              {`Bảng số (${data.points.length} điểm)`}
              <ChevronDown aria-hidden="true" className="group-open:rotate-180" />
            </summary>
            <Table data-testid="env-table" className="tabular-nums" containerProps={{
              className: 'max-h-96 overflow-auto rounded-b-xl border-t',
              tabIndex: 0,
              role: 'region',
              'aria-label': 'Số đo nhiệt độ và độ ẩm',
            }}>
              <caption className="sr-only">{`Nhiệt độ và độ ẩm, ${info.label.toLowerCase()}, ${info.tick}`}</caption>
              <TableHeader className="sticky top-0 bg-card">
                <TableRow>
                  <TableHead scope="col">Thời điểm</TableHead>
                  <TableHead scope="col" className="text-right">Số mẫu</TableHead>
                  <TableHead scope="col" className="text-right">Nhiệt độ TB (min–max) °C</TableHead>
                  <TableHead scope="col" className="text-right">Độ ẩm TB (min–max) %</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.points.map(p => (
                  <TableRow key={p.at} data-at={p.at}>
                    <TableCell>{formatDateTime(p.at)}</TableCell>
                    <TableCell className="text-right">{p.samples}</TableCell>
                    <TableCell className="text-right">{`${formatNumber(p.temperature, '', 2).trim()} (${formatNumber(p.temperatureMin, '', 1).trim()}–${formatNumber(p.temperatureMax, '', 1).trim()})`}</TableCell>
                    <TableCell className="text-right">{`${formatNumber(p.humidity, '', 2).trim()} (${formatNumber(p.humidityMin, '', 1).trim()}–${formatNumber(p.humidityMax, '', 1).trim()})`}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </details>
        </Card>
      </>
    );
  }

  return (
    <div className="grid min-w-0 gap-4">
      <h2>Môi trường</h2>
      <Card className="py-4">
        <CardContent className="grid min-w-0 gap-3 px-4 md:px-5">
          {devices && devices.length > 1 && (
            <div className="grid min-w-0 gap-1.5 md:max-w-xs">
              <Label htmlFor="env-device">Thiết bị</Label>
              <NativeSelect id="env-device" value={selected ?? ''} onChange={event => setDeviceId(event.target.value)}>
                {devices.map(device => <option key={device.id} value={device.id}>{device.name}</option>)}
              </NativeSelect>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex gap-1 rounded-lg bg-muted p-1" role="group" aria-label="Khoảng thời gian">
              {(['24h', '7d'] as const).map(key => (
                <Button key={key} size="sm" data-testid={`range-${key}`} aria-pressed={range === key} variant={range === key ? 'default' : 'ghost'}
                  onClick={() => setRange(key)}>{RANGE_BUTTONS[key]}</Button>
              ))}
            </div>
            <Button data-testid="csv-export" variant="outline" onClick={() => { void exportCsv(); }}
              disabled={!selected || load.kind !== 'ready' || stale || exporting}>
              <Download aria-hidden="true" />
              {exporting ? 'Đang xuất…' : 'Xuất CSV'}
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">{`Đang xem: ${info.label} tính tới bây giờ, ${info.tick}. CSV dùng cùng khoảng và độ chia.`}</p>
        </CardContent>
      </Card>
      {body}
    </div>
  );
}
