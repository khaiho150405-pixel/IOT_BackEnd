import { useLocation } from 'react-router-dom';
import './room.css';
import { useConnection, useDevices, useSession } from '../../api/services';
import type { DeviceView } from '../../api/types';
import { ScreenState, StatusBadge, formatAge, formatDateTime, formatNumber, formatTime } from '../../ui';
import { ControlPanel } from '../control/ControlPanel';
import { formatUptime } from './format';
import { LatencyPanel } from '../latency/LatencyPanel';

function ledText(device: DeviceView): string {
  if (device.connected === false && device.ledEnabled === undefined) return 'Chưa rõ';
  if (device.ledEnabled === true) return 'Bật';
  if (device.ledEnabled === false) return 'Tắt';
  return 'Chưa rõ';
}

function StatusCard({ device }: { device: DeviceView }) {
  const connection = useConnection();
  const sample = connection.device.lastSampleAt;
  const sensor = device.sensor;
  return (
    <section className="card stack room-status" aria-labelledby="room-title">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 id="room-title">{device.name}</h2>
        <StatusBadge kind={connection.device.state === 'unknown' ? 'unknown' : device.connected ? 'online' : 'offline'} />
      </div>
      <dl className="metrics">
        <div className="metric"><dt>Nhiệt độ</dt><dd data-testid="room-temperature">{formatNumber(sensor?.temperature, '°C')}</dd></div>
        <div className="metric"><dt>Độ ẩm</dt><dd data-testid="room-humidity">{formatNumber(sensor?.humidity, '%', 0)}</dd></div>
        <div className="metric"><dt>Đèn</dt><dd data-testid="room-led">{ledText(device)}</dd></div>
        <div className="metric"><dt>Tuổi mẫu</dt><dd style={{ fontSize: '1.1rem' }}>{sample ? formatAge(sample) : '—'}</dd></div>
      </dl>
      <p className={sample ? 'muted' : 'error-text'} data-testid="room-sample">
        {sample ? `Mẫu cuối lúc ${formatTime(sample)}` : 'Chưa có mẫu'}
        {sample && connection.device.state !== 'online' ? ' (dữ liệu cũ, ESP32 không báo thêm)' : ''}
      </p>
    </section>
  );
}

/** Only accounts that may see diagnostics get these fields from the backend (never guests). */
function DiagnosticsCard({ device }: { device: DeviceView }) {
  const reset = device.resetReason ?? 'Không xác định';
  return (
    <section className="card stack room-diag" aria-labelledby="diag-title">
      <h2 id="diag-title">Chẩn đoán ESP32</h2>
      <dl className="facts">
        <div><dt>Sóng Wi-Fi</dt><dd data-testid="diag-rssi">{typeof device.rssiDbm === 'number' ? `${device.rssiDbm} dBm` : '—'}</dd></div>
        <div><dt>Đã chạy liên tục</dt><dd data-testid="diag-uptime">{formatUptime(device.uptimeMs)}</dd></div>
        <div>
          <dt>Khởi động gần nhất{device.bootAtEstimated !== false ? ' (ước tính)' : ''}</dt>
          <dd data-testid="diag-boot">{device.bootAt ? formatDateTime(device.bootAt) : 'Không xác định'}</dd>
        </div>
        <div><dt>Lý do khởi động</dt><dd data-testid="diag-reset">{reset}</dd></div>
        <div><dt>Chẩn đoán lúc</dt><dd>{device.sampledAt ? formatTime(device.sampledAt) : '—'}</dd></div>
      </dl>
    </section>
  );
}

/**
 * Màn Phòng: connection and sample state first, then lamp, music and typed command, then the
 * owner's diagnostics. Guests see the public view with a way to sign in.
 */
export function RoomPage() {
  const { signedIn } = useSession();
  const { devices, primary, live } = useDevices();
  // Latency measuring mode (G1): /app/?do-tre=1
  const measuring = new URLSearchParams(useLocation().search).get('do-tre') === '1';

  if (devices === null) {
    return live.server === 'offline'
      ? <ScreenState kind="disconnected" hint="Chưa có dữ liệu để hiện. Trang sẽ tự thử lại." />
      : <ScreenState kind="loading" />;
  }
  if (!primary) return <ScreenState kind="empty" title="Chưa có thiết bị" hint="Bật ESP32 và đợi thiết bị kết nối với máy chủ." />;

  return (
    <div className="stack">
      <h2>Phòng</h2>
      <div className="room-grid">
        <StatusCard device={primary} />
        <div className="room-control"><ControlPanel device={primary} /></div>
        {signedIn && primary.sampledAt !== undefined && <DiagnosticsCard device={primary} />}
        {signedIn && measuring && <LatencyPanel device={primary} />}
      </div>
    </div>
  );
}
