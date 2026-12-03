import { useCallback, useEffect, useState } from 'react';
import type { ComponentProps } from 'react';
import { AudioLines, Check, CircleAlert, CircuitBoard, Cloud, Cpu, MemoryStick, Server } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { ApiError } from '../../api/errors';
import { useHttp, useServices } from '../../api/services';
import { Alert, AlertDescription, AlertTitle } from '../../components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';
import { ScreenState, StatusBadge, formatDateTime, formatTime } from '../../ui';
import { SettingsCard } from './SettingsCard';
import { effectiveLabel, formatBytes, formatMiB, formatMs, formatPercent, providerLabel, serviceBadge, stageText, systemMessage } from './format';
import type { SettingsView, SystemMetrics } from './types';

/** Màn Hệ thống đọc lại số đo mỗi chừng này (probe phía máy chủ có cache ~5 giây). */
export const POLL_MS = 5000;

type Load<T> = { kind: 'loading' } | { kind: 'error'; error: ApiError } | { kind: 'ready'; data: T; stale?: ApiError };

const asApiError = (error: unknown) => (error instanceof ApiError ? error : new ApiError('UNKNOWN', String(error)));

function ServiceCard({ id, name, icon: Icon, state, message, checkedAt, latencyMs, model }: {
  id: string; name: string; icon: LucideIcon; state: string; message: string; checkedAt?: string; latencyMs?: number | null; model?: string;
}) {
  const badge = id === 'gemini' && state === 'ok' ? { kind: 'confirmed', label: 'Đã cấu hình' } as const : serviceBadge(state);
  return (
    <li className="min-w-0" data-testid={`svc-${id}`} data-state={state}>
      <Card className="h-full gap-3">
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="flex min-w-0 items-center gap-2">
              <Icon aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" strokeWidth={1.75} />
              <h4>{name}</h4>
            </CardTitle>
            <StatusBadge {...badge} />
          </div>
          {model && !message.includes(model) && <CardDescription>{model}</CardDescription>}
        </CardHeader>
        <CardContent className="grid gap-2 text-sm">
          <p>{systemMessage(message)}</p>
          {checkedAt && (
            <p className="text-muted-foreground tabular-nums">
              Kiểm lúc <time dateTime={checkedAt}>{formatTime(checkedAt)}</time>
              {latencyMs != null ? ` · trả lời sau ${formatMs(latencyMs)}` : ''}
            </p>
          )}
        </CardContent>
      </Card>
    </li>
  );
}

function Services({ metrics }: { metrics: SystemMetrics }) {
  const { ollama, bridge, gemini } = metrics.services;
  const effective = metrics.assistant.effective;
  return (
    <section className="grid gap-3" aria-labelledby="sys-services-title">
      <h3 id="sys-services-title">Dịch vụ AI</h3>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" role="list">
        <ServiceCard id="ollama" name="Ollama" icon={Server} model={ollama.model} state={ollama.state} message={ollama.message}
          checkedAt={ollama.checkedAt} latencyMs={ollama.latencyMs} />
        <ServiceCard id="bridge" name="Cầu nối giọng nói" icon={AudioLines} state={bridge.state} message={bridge.message}
          checkedAt={bridge.checkedAt} latencyMs={bridge.latencyMs} />
        <ServiceCard id="gemini" name="Gemini" icon={Cloud} state={gemini.state} message={gemini.message} />
      </ul>
      <Alert role="note" variant={effective.reason ? 'warning' : 'default'} data-testid="sys-effective" data-provider={effective.provider}>
        <CircuitBoard aria-hidden="true" />
        <AlertTitle>Lượt kế tiếp dùng {effectiveLabel(effective)}</AlertTitle>
        {effective.reason && <AlertDescription>{systemMessage(effective.reason)}</AlertDescription>}
      </Alert>
    </section>
  );
}

function MetricCard({ title, icon: Icon, available, children, ...props }: ComponentProps<typeof Card> & {
  title: string; icon: LucideIcon; available: boolean;
}) {
  return (
    <Card className="min-w-0 gap-3" {...props}>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="flex items-center gap-2">
            <Icon aria-hidden="true" className="size-[18px] text-muted-foreground" strokeWidth={1.75} />
            <h4>{title}</h4>
          </CardTitle>
          <StatusBadge kind={available ? 'confirmed' : 'unknown'} label={available ? 'Có số liệu' : 'Không có số liệu'} />
        </div>
      </CardHeader>
      <CardContent className="grid gap-2 text-sm tabular-nums">{children}</CardContent>
    </Card>
  );
}

function Machine({ metrics }: { metrics: SystemMetrics }) {
  const { machine, process } = metrics.host;
  const { gpu } = metrics;
  return (
    <section className="grid gap-3" aria-labelledby="sys-machine-title">
      <h3 id="sys-machine-title">Máy chủ</h3>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <MetricCard title="CPU" icon={Cpu} available={machine.cpuPercent !== null}>
          <dl className="grid gap-3">
            <div>
              <dt className="text-muted-foreground">Cả máy · {machine.cores} lõi</dt>
              <dd className="text-lg font-semibold" data-testid="cpu-machine">{formatPercent(machine.cpuPercent)}</dd>
            </div>
            <div className="border-t pt-3">
              <dt className="text-muted-foreground">Tiến trình máy chủ · tính trên mọi lõi</dt>
              <dd className="font-medium" data-testid="cpu-process">{formatPercent(process.cpuPercent)}</dd>
            </div>
          </dl>
        </MetricCard>
        <MetricCard title="RAM" icon={MemoryStick} available>
          <dl className="grid gap-3">
            <div>
              <dt className="text-muted-foreground">Cả máy · {formatPercent(machine.memoryPercent)} đang dùng</dt>
              <dd className="text-lg font-semibold" data-testid="ram-machine">{formatBytes(machine.memoryUsedBytes)} / {formatBytes(machine.memoryTotalBytes)}</dd>
            </div>
            <div className="border-t pt-3">
              <dt className="text-muted-foreground">Tiến trình máy chủ · bộ nhớ thường trú (RSS)</dt>
              <dd className="font-medium" data-testid="ram-process">{formatBytes(process.rssBytes)}</dd>
            </div>
          </dl>
        </MetricCard>
        <MetricCard title="GPU" icon={CircuitBoard} available={gpu.available} data-testid="gpu" data-available={gpu.available}>
          {gpu.available ? (
            <ul className="grid gap-3" role="list">
              {gpu.devices.map((device, index) => (
                <li key={`${device.name}-${index}`} className="grid gap-1">
                  <strong>{device.name}</strong>
                  <p>Tải {device.utilPercent === null ? 'chưa đo' : formatPercent(device.utilPercent)}</p>
                  <p className="text-muted-foreground">VRAM {formatMiB(device.memoryUsedMiB)} / {formatMiB(device.memoryTotalMiB)}</p>
                </li>
              ))}
            </ul>
          ) : gpu.reason && <p className="text-muted-foreground">{systemMessage(gpu.reason)}</p>}
        </MetricCard>
      </div>
      <p className="text-sm text-muted-foreground tabular-nums" data-testid="metrics-at">
        Số đo lúc <time dateTime={metrics.at}>{formatTime(metrics.at)}</time> · tự cập nhật mỗi {POLL_MS / 1000} giây
      </p>
    </section>
  );
}

const SOURCE: Record<string, string> = { mic: 'Mic ESP32', keyboard: 'Bàn phím' };

function LastTurn({ metrics }: { metrics: SystemMetrics }) {
  const turn = metrics.lastTurn;
  return (
    <section aria-labelledby="sys-turn-title">
      <Card>
        <CardHeader><CardTitle><h3 id="sys-turn-title">Lượt gần nhất</h3></CardTitle></CardHeader>
        <CardContent className="grid gap-3 text-sm tabular-nums">
          {!turn ? <p className="text-muted-foreground">Chưa có lượt hội thoại nào được ghi.</p> : (
            <>
              <p className="text-muted-foreground">
                <time dateTime={turn.at}>{formatDateTime(turn.at)}</time> · {turn.source ? SOURCE[turn.source] : 'Không rõ nguồn'}
                {turn.deviceName ? ` · ${turn.deviceName}` : ''}
              </p>
              <p>Nguồn trả lời <strong data-testid="last-provider">{providerLabel(turn.provider)}</strong></p>
              <dl className="grid grid-cols-2 gap-3 rounded-lg border p-3 [&_dt]:text-muted-foreground [&_dd]:font-medium" aria-label="Thời gian từng khâu">
                <div data-testid="stage-asr"><dt>Nhận dạng (ASR)</dt><dd>{stageText(turn.stages.asr)}</dd></div>
                <div data-testid="stage-llm"><dt>Mô hình (LLM)</dt><dd>{stageText(turn.stages.llm)}</dd></div>
                <div data-testid="stage-tts"><dt>Tạo giọng (TTS)</dt><dd>{stageText(turn.stages.tts)}</dd></div>
                <div data-testid="stage-total"><dt>Tổng tới khi có trả lời</dt><dd>{stageText(turn.stages.total)}</dd></div>
              </dl>
              <p className="text-muted-foreground">Các khâu chạy song song. Chẳng hạn, trợ lý có thể tạo giọng trong lúc chờ đèn xác nhận.</p>
            </>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

/** Hệ thống: trạng thái Ollama/bridge/Gemini, CPU/RAM/GPU, lượt gần nhất, cài đặt trợ lý. */
export function SystemPage() {
  const http = useHttp();
  const { live } = useServices();
  const [metrics, setMetrics] = useState<Load<SystemMetrics>>({ kind: 'loading' });
  const [settings, setSettings] = useState<Load<SettingsView>>({ kind: 'loading' });
  const [notice, setNotice] = useState<string | null>(null);

  const loadMetrics = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await http.get<SystemMetrics>('/api/system/metrics', { signal });
      if (!signal?.aborted) setMetrics({ kind: 'ready', data });
    } catch (error) {
      if (signal?.aborted) return;
      const failure = asApiError(error);
      // Mất kết nối: giữ số cuối, ghi rõ là số cũ.
      setMetrics(previous => (previous.kind === 'ready' && failure.code === 'NETWORK' ? { ...previous, stale: failure } : { kind: 'error', error: failure }));
    }
  }, [http]);

  const loadSettings = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await http.get<SettingsView>('/api/assistant/settings', { signal });
      if (!signal?.aborted) setSettings({ kind: 'ready', data });
    } catch (error) {
      if (!signal?.aborted) setSettings(previous => (previous.kind === 'ready' ? previous : { kind: 'error', error: asApiError(error) }));
    }
  }, [http]);

  useEffect(() => {
    const controller = new AbortController();
    void loadMetrics(controller.signal);
    const timer = setInterval(() => { void loadMetrics(controller.signal); }, POLL_MS);
    return () => { controller.abort(); clearInterval(timer); };
  }, [loadMetrics]);

  useEffect(() => {
    const controller = new AbortController();
    void loadSettings(controller.signal);
    // Lưu ở tab khác (settings.changed) hoặc lỡ sự kiện khi mất mạng: đọc lại.
    const offEvent = live.onEvent(event => { if (event.type === 'settings.changed') void loadSettings(controller.signal); });
    const offReset = live.onReset(() => { void loadSettings(controller.signal); });
    return () => { controller.abort(); offEvent(); offReset(); };
  }, [live, loadSettings]);

  const title = <h2 className="text-xl font-semibold tracking-tight md:text-2xl">Hệ thống</h2>;
  if (metrics.kind !== 'ready') {
    const error = metrics.kind === 'error' ? metrics.error : null;
    return (
      <div className="grid min-w-0 gap-4">
        {title}
        {!error ? <ScreenState kind="loading" /> : error.code === 'FORBIDDEN' || error.code === 'UNAUTHENTICATED' ?
          <ScreenState kind="forbidden" hint="Đăng nhập bằng tài khoản chủ để xem tình trạng máy chủ." /> :
          error.code === 'NETWORK' ? <ScreenState kind="disconnected" hint="Chưa đọc được số đo. Trang tự thử lại mỗi 5 giây." /> :
            <ScreenState kind="empty" title="Không đọc được số đo" hint={error.userMessage} />}
      </div>
    );
  }

  const data = metrics.data;
  return (
    <div className="grid min-w-0 gap-4">
      {title}
      {metrics.stale && (
        <Alert variant="warning" role="status" data-testid="metrics-stale">
          <CircleAlert aria-hidden="true" />
          <AlertDescription className="tabular-nums">Mất kết nối máy chủ. Số đo dưới đây là của lúc {formatTime(data.at)}.</AlertDescription>
        </Alert>
      )}
      <Services metrics={data} />
      <Machine metrics={data} />
      {settings.kind === 'ready' ? (
        <div className="grid min-w-0 gap-4">
          {notice && (
            <Alert variant="success" role="status" data-testid="settings-saved">
              <Check aria-hidden="true" />
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
          )}
          <SettingsCard view={settings.data} live={data.assistant}
            onSaved={view => {
              setSettings({ kind: 'ready', data: view });
              setNotice(`Đã lưu phiên bản ${view.version}. Lượt kế tiếp dùng cài đặt này.`);
              void loadMetrics();
            }}
            onConflict={() => {
              setNotice(null);
              void loadSettings();
            }} />
        </div>
      ) : settings.kind === 'loading' ? <ScreenState kind="loading" /> : (
        <ScreenState kind={settings.error.code === 'FORBIDDEN' ? 'forbidden' : 'empty'} title="Không đọc được cài đặt trợ lý"
          hint={settings.error.userMessage} />
      )}
      <LastTurn metrics={data} />
    </div>
  );
}
