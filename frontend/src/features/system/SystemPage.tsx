import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../../api/errors';
import { useHttp, useServices } from '../../api/services';
import { ScreenState, StatusBadge, formatDateTime, formatTime } from '../../ui';
import { SettingsCard } from './SettingsCard';
import { formatBytes, formatMiB, formatMs, formatPercent, providerLabel, serviceBadge, stageText } from './format';
import type { SettingsView, SystemMetrics } from './types';
import './system.css';

/** Màn Hệ thống đọc lại số đo mỗi chừng này (probe phía máy chủ có cache ~5 giây). */
export const POLL_MS = 5000;

type Load<T> = { kind: 'loading' } | { kind: 'error'; error: ApiError } | { kind: 'ready'; data: T; stale?: ApiError };

const asApiError = (error: unknown) => (error instanceof ApiError ? error : new ApiError('UNKNOWN', String(error)));

function ServiceRow({ id, name, state, message, checkedAt, latencyMs, extra }: {
  id: string; name: string; state: string; message: string; checkedAt?: string; latencyMs?: number | null; extra?: string;
}) {
  const badge = serviceBadge(state);
  return (
    <li className="sys-service" data-testid={`svc-${id}`} data-state={state}>
      <div className="sys-service-head">
        <strong>{name}</strong>
        <StatusBadge kind={badge.kind} label={badge.label} />
      </div>
      <p>{message}</p>
      {extra && <p className="muted">{extra}</p>}
      {checkedAt && <p className="muted">Kiểm lúc {formatTime(checkedAt)}{latencyMs != null ? ` · trả lời sau ${formatMs(latencyMs)}` : ''}</p>}
    </li>
  );
}

function Services({ metrics }: { metrics: SystemMetrics }) {
  const { ollama, bridge, gemini } = metrics.services;
  const effective = metrics.assistant.effective;
  return (
    <section className="card stack" aria-labelledby="sys-services-title">
      <h3 id="sys-services-title">Dịch vụ AI</h3>
      <ul className="sys-services">
        <ServiceRow id="ollama" name={`Ollama · ${ollama.model}`} state={ollama.state} message={ollama.message}
          checkedAt={ollama.checkedAt} latencyMs={ollama.latencyMs} />
        <ServiceRow id="bridge" name="Cầu nối giọng nói (nhận dạng và đọc)" state={bridge.state} message={bridge.message}
          checkedAt={bridge.checkedAt} latencyMs={bridge.latencyMs} />
        <ServiceRow id="gemini" name="Gemini (đám mây)" state={gemini.state} message={gemini.message}
          extra={gemini.inUse ? 'Lượt kế tiếp dùng Gemini.' : 'Lượt kế tiếp không gửi gì sang Gemini.'} />
      </ul>
      <div className="sys-now" data-testid="sys-effective" data-provider={effective.provider}>
        <p>Lượt kế tiếp dùng: <strong>{effective.label}</strong></p>
        {effective.reason && <p className="sys-reason"><span aria-hidden="true">! </span>{effective.reason}</p>}
      </div>
    </section>
  );
}

function Machine({ metrics }: { metrics: SystemMetrics }) {
  const { machine, process } = metrics.host;
  const { gpu } = metrics;
  return (
    <section className="card stack" aria-labelledby="sys-machine-title">
      <h3 id="sys-machine-title">Máy chủ</h3>
      <dl className="sys-numbers">
        <div><dt>CPU cả máy</dt><dd data-testid="cpu-machine">{formatPercent(machine.cpuPercent)}</dd><dd className="muted">{machine.cores} lõi</dd></div>
        <div><dt>RAM cả máy</dt><dd data-testid="ram-machine">{formatBytes(machine.memoryUsedBytes)} / {formatBytes(machine.memoryTotalBytes)}</dd>
          <dd className="muted">{formatPercent(machine.memoryPercent)} đang dùng</dd></div>
        <div><dt>CPU tiến trình backend</dt><dd data-testid="cpu-process">{formatPercent(process.cpuPercent)}</dd><dd className="muted">tính trên mọi lõi</dd></div>
        <div><dt>RAM tiến trình backend</dt><dd data-testid="ram-process">{formatBytes(process.rssBytes)}</dd><dd className="muted">bộ nhớ thường trú (RSS)</dd></div>
      </dl>
      <div data-testid="gpu" data-available={gpu.available}>
        <h4>GPU</h4>
        {gpu.available ? (
          <ul className="sys-gpus">
            {gpu.devices.map((device, index) => (
              <li key={`${device.name}-${index}`}>
                <strong>{device.name}</strong>: tải {device.utilPercent === null ? '—' : formatPercent(device.utilPercent)},
                VRAM {formatMiB(device.memoryUsedMiB)} / {formatMiB(device.memoryTotalMiB)}
              </li>
            ))}
          </ul>
        ) : <p className="sys-reason"><span aria-hidden="true">○ </span>{gpu.reason}</p>}
      </div>
      <p className="muted" data-testid="metrics-at">Số đo lúc {formatTime(metrics.at)} · tự cập nhật mỗi {POLL_MS / 1000} giây</p>
    </section>
  );
}

const SOURCE: Record<string, string> = { mic: 'Mic ESP32', keyboard: 'Bàn phím' };

function LastTurn({ metrics }: { metrics: SystemMetrics }) {
  const turn = metrics.lastTurn;
  return (
    <section className="card stack" aria-labelledby="sys-turn-title">
      <h3 id="sys-turn-title">Lượt gần nhất</h3>
      {!turn ? <p className="muted">Chưa có lượt hội thoại nào được ghi.</p> : (
        <>
          <p>
            <time dateTime={turn.at}>{formatDateTime(turn.at)}</time> · {turn.source ? SOURCE[turn.source] : 'Không rõ nguồn'}
            {turn.deviceName ? ` · ${turn.deviceName}` : ''}
          </p>
          <p>Trả lời bởi: <strong data-testid="last-provider">{providerLabel(turn.provider)}</strong></p>
          <dl className="sys-stages" aria-label="Thời gian từng khâu">
            <div data-testid="stage-asr"><dt>Nhận dạng (ASR)</dt><dd>{stageText(turn.stages.asr)}</dd></div>
            <div data-testid="stage-llm"><dt>Mô hình (LLM)</dt><dd>{stageText(turn.stages.llm)}</dd></div>
            <div data-testid="stage-tts"><dt>Tạo giọng (TTS)</dt><dd>{stageText(turn.stages.tts)}</dd></div>
            <div data-testid="stage-total"><dt>Tổng tới khi có trả lời</dt><dd>{stageText(turn.stages.total)}</dd></div>
          </dl>
          <p className="muted">Các khâu chạy song song (tạo giọng trong lúc chờ đèn xác nhận) không cộng dồn.</p>
        </>
      )}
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

  if (metrics.kind === 'loading') return <div className="stack"><h2>Hệ thống</h2><ScreenState kind="loading" /></div>;
  if (metrics.kind === 'error') {
    const { error } = metrics;
    return (
      <div className="stack">
        <h2>Hệ thống</h2>
        {error.code === 'FORBIDDEN' || error.code === 'UNAUTHENTICATED' ?
          <ScreenState kind="forbidden" hint="Đăng nhập bằng tài khoản chủ để xem tình trạng máy chủ." /> :
          error.code === 'NETWORK' ? <ScreenState kind="disconnected" hint="Chưa đọc được số đo. Trang tự thử lại mỗi 5 giây." /> :
            <ScreenState kind="empty" title="Không đọc được số đo" hint={error.userMessage} />}
      </div>
    );
  }

  const data = metrics.data;
  return (
    <div className="stack sys">
      <h2>Hệ thống</h2>
      {metrics.stale && (
        <p className="sys-notice" data-tone="warn" role="status" data-testid="metrics-stale">
          ○ Mất kết nối máy chủ. Số đo dưới đây là của lúc {formatTime(data.at)}.
        </p>
      )}
      <div className="sys-grid">
        <Services metrics={data} />
        <Machine metrics={data} />
        <LastTurn metrics={data} />
        {settings.kind === 'ready' ? (
          <div className="stack">
            {notice && <p className="sys-notice" data-tone="ok" role="status" data-testid="settings-saved">✓ {notice}</p>}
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
      </div>
    </div>
  );
}
