import { useConnection, useDevices, useSession } from '../api/services';
import { LinkButton, ScreenState, StatusBadge, formatAge, formatNumber, formatTime } from '../ui';
import type { DeviceView } from '../api/types';

function ledText(device: DeviceView): string {
  if (device.ledEnabled === true) return 'Bật';
  if (device.ledEnabled === false) return 'Tắt';
  return 'Chưa rõ';
}

function DeviceCard({ device, signedIn }: { device: DeviceView; signedIn: boolean }) {
  const sensor = device.sensor;
  return (
    <section className="card" aria-labelledby={`device-${device.id}`}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 id={`device-${device.id}`}>{device.name}</h2>
        <StatusBadge kind={device.connected ? 'online' : 'offline'} />
      </div>
      <dl className="metrics">
        <div className="metric"><dt>Nhiệt độ</dt><dd>{formatNumber(sensor?.temperature, '°C')}</dd></div>
        <div className="metric"><dt>Độ ẩm</dt><dd>{formatNumber(sensor?.humidity, '%', 0)}</dd></div>
        <div className="metric"><dt>Đèn</dt><dd>{ledText(device)}</dd></div>
        <div className="metric">
          <dt>Mẫu cuối</dt>
          <dd style={{ fontSize: '1rem' }}>{sensor ? `Lúc ${formatTime(sensor.receivedAt)}` : 'Chưa có mẫu'}</dd>
        </div>
      </dl>
      {signedIn && typeof device.rssiDbm === 'number' && (
        <p className="muted">Sóng Wi-Fi: {device.rssiDbm} dBm</p>
      )}
    </section>
  );
}

/**
 * Fallback "Phòng" screen shown at "/" until feature DK supplies the real one. Guests see the
 * public snapshot; signed-in accounts see the same cards plus whatever extra fields the backend
 * sends them.
 */
export function OverviewPage() {
  const { signedIn } = useSession();
  const { devices, live } = useDevices();
  const connection = useConnection();

  let body;
  if (devices === null) {
    body = live.server === 'offline'
      ? <ScreenState kind="disconnected" hint="Chưa có dữ liệu để hiện. Trang sẽ tự thử lại." />
      : <ScreenState kind="loading" />;
  } else if (devices.length === 0) {
    body = <ScreenState kind="empty" title="Chưa có thiết bị" hint="Bật ESP32 và đợi thiết bị kết nối với máy chủ." />;
  } else {
    body = <div className="stack">{devices.map(device => <DeviceCard key={device.id} device={device} signedIn={signedIn} />)}</div>;
  }

  const lastSample = connection.device.lastSampleAt;
  return (
    <div className="stack">
      <h2>Phòng</h2>
      {!signedIn && (
        <div className="card row" style={{ justifyContent: 'space-between' }}>
          <p>Bạn đang xem ở chế độ khách (chỉ đọc).</p>
          <LinkButton to="/dang-nhap" variant="primary">Đăng nhập để điều khiển</LinkButton>
        </div>
      )}
      <div className="grid-2">
        {body}
        <section className="card" aria-labelledby="conn-title">
          <h2 id="conn-title">Kết nối</h2>
          <ul className="list">
            <li>Máy chủ: {connection.server === 'online' ? 'đang nhận dữ liệu trực tiếp' : connection.server === 'offline' ? 'không tới được' : 'đang kết nối lại'}</li>
            <li>ESP32: {connection.device.state === 'online' ? 'đang kết nối' : connection.device.state === 'offline' ? 'đang offline' : 'chưa rõ'}</li>
            <li>{lastSample ? `Mẫu cuối lúc ${formatTime(lastSample)} (${formatAge(lastSample)})` : 'Chưa có mẫu'}</li>
          </ul>
        </section>
      </div>
    </div>
  );
}
