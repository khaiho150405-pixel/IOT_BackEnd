import { useCallback, useEffect, useRef, useState } from 'react';
import { useConnection, useHttp } from '../../api/services';
import type { DeviceView } from '../../api/types';
import { Button } from '../../ui';
import { controlLock } from '../control/lock';
import { MIN_EVENTS, TARGET_P95_MS, formatMs, percentile, summarize } from './stats';
import type { DisplayEvent, DisplayKind } from './stats';

const COMMAND_RUNS = 10;

/** Runs `done` once the browser has painted the current render (two animation frames). */
function afterPaint(done: () => void) {
  if (typeof requestAnimationFrame !== 'function') { setTimeout(done, 0); return; }
  requestAnimationFrame(() => requestAnimationFrame(done));
}

/**
 * Records, for every new value the backend stamped (`sensor.receivedAt` when a sample arrived,
 * `ledAckAt` when the board's LED ACK arrived), how long until this page had painted it.
 * The first value seen is skipped (it may be old). Needs the browser and backend clocks to agree:
 * exact on the laptop itself, NTP-synchronised elsewhere.
 */
function useDisplayLatency(device: DeviceView) {
  const [events, setEvents] = useState<DisplayEvent[]>([]);
  const seen = useRef<Record<DisplayKind, string | null | undefined>>({ sample: undefined, ack: undefined });

  const observe = useCallback((kind: DisplayKind, stamp: string | null | undefined) => {
    const previous = seen.current[kind];
    seen.current[kind] = stamp;
    if (previous === undefined || !stamp || stamp === previous) return;
    afterPaint(() => {
      const ms = Date.now() - Date.parse(stamp);
      if (Number.isFinite(ms)) setEvents(list => [...list, { kind, ms: Math.max(0, ms) }]);
    });
  }, []);

  const sample = device.sensor?.receivedAt;
  const ack = device.ledAckAt;
  useEffect(() => { observe('sample', sample ?? null); }, [observe, sample]);
  useEffect(() => { observe('ack', ack ?? null); }, [observe, ack]);
  return { events, clear: () => setEvents([]) };
}

/** Measuring mode, opened with /app/?do-tre=1 (G1). Same page for the LAN and for the tunnel. */
export function LatencyPanel({ device }: { device: DeviceView }) {
  const http = useHttp();
  const connection = useConnection();
  const display = useDisplayLatency(device);
  const [commands, setCommands] = useState<number[]>([]);
  const [timeouts, setTimeouts] = useState(0);
  const [failures, setFailures] = useState(0);
  const [running, setRunning] = useState(false);
  const summary = summarize(display.events);
  const lock = controlLock(connection, device);

  const runCommands = async () => {
    setRunning(true);
    let target = device.ledEnabled !== true;
    try {
      for (let i = 0; i < COMMAND_RUNS; i++) {
        const started = performance.now();
        const result = await http.command({ path: `/api/devices/${encodeURIComponent(device.id)}/led`, body: { enabled: target } });
        if (result.state === 'confirmed') setCommands(list => [...list, performance.now() - started]);
        else if (result.error?.code === 'ACK_TIMEOUT' || result.state === 'unconfirmed') setTimeouts(n => n + 1);
        else { setFailures(n => n + 1); break; }
        target = !target;
      }
    } finally {
      setRunning(false);
    }
  };

  const verdict = !summary.ready ? `Cần ít nhất ${MIN_EVENTS} sự kiện (đang có ${summary.count}).`
    : summary.p95! <= TARGET_P95_MS ? `Đạt: p95 ${formatMs(summary.p95)} ≤ ${formatMs(TARGET_P95_MS)}.` : `Chưa đạt: p95 ${formatMs(summary.p95)} > ${formatMs(TARGET_P95_MS)}.`;

  return (
    <section className="card stack" aria-labelledby="latency-title" data-testid="latency-panel">
      <h2 id="latency-title">Đo độ trễ hiển thị</h2>
      <p className="muted">
        Từ lúc máy chủ nhận mẫu cảm biến hoặc nhận xác nhận đèn tới lúc trang này vẽ xong. Chỉ đúng khi đồng hồ trình duyệt
        và máy chủ khớp nhau (cùng máy, hoặc đã đồng bộ giờ). Chu kỳ gửi mẫu của ESP32 khoảng 2 giây không tính vào đây.
      </p>
      <dl className="facts">
        <div><dt>Số sự kiện (mẫu / xác nhận đèn)</dt><dd data-testid="latency-count" data-count={summary.count}>{summary.count} ({summary.byKind.sample} / {summary.byKind.ack})</dd></div>
        <div><dt>p50</dt><dd data-testid="latency-p50">{summary.ready ? formatMs(summary.p50) : '—'}</dd></div>
        <div><dt>p95</dt><dd data-testid="latency-p95" data-ms={summary.ready ? Math.round(summary.p95!) : undefined}>{summary.ready ? formatMs(summary.p95) : '—'}</dd></div>
        <div><dt>Lâu nhất</dt><dd>{formatMs(summary.max)}</dd></div>
      </dl>
      <p className={summary.ready && summary.p95! > TARGET_P95_MS ? 'error-text' : ''} data-testid="latency-verdict" role="status">{verdict}</p>
      <h3>Lệnh đèn → xác nhận (ACK)</h3>
      <dl className="facts">
        <div><dt>Số lệnh đã xác nhận</dt><dd data-testid="latency-commands">{commands.length}</dd></div>
        <div><dt>p50 / p95</dt><dd data-testid="latency-cmd">{formatMs(percentile(commands, 50))} / {formatMs(percentile(commands, 95))}</dd></div>
        <div><dt>Số lần hết hạn ACK</dt><dd data-testid="latency-timeouts">{timeouts}</dd></div>
        {failures > 0 && <div><dt>Lỗi khác (dừng đo)</dt><dd>{failures}</dd></div>}
      </dl>
      {lock && <p className="muted">{lock}</p>}
      <div className="row">
        <Button variant="primary" data-testid="latency-run" disabled={running || !!lock} onClick={() => { void runCommands(); }}>
          {running ? 'Đang đo…' : `Đo ${COMMAND_RUNS} lệnh đèn`}
        </Button>
        <Button onClick={() => { display.clear(); setCommands([]); setTimeouts(0); setFailures(0); }}>Xóa số đo</Button>
      </div>
    </section>
  );
}
