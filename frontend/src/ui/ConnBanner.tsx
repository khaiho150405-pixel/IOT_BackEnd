import { useConnection, useLiveState } from '../api/services';
import type { Connection } from '../api/types';
import { StatusBadge } from './StatusBadge';
import { formatTime } from './format';

/** The two always-visible connection pills (testids from PLAN 3.3). */
export function ConnectionPills({ connection }: { connection: Connection }) {
  const { server, device } = connection;
  return (
    <div className="pills">
      <StatusBadge
        testId="conn-server"
        kind={server === 'offline' ? 'offline' : server}
        prefix="Máy chủ"
        label={server === 'online' ? 'Trực tuyến' : server === 'offline' ? 'Mất kết nối' : 'Đang kết nối lại'}
      />
      <StatusBadge testId="conn-device" kind={device.state} prefix="ESP32" />
    </div>
  );
}

/** Shown while the browser cannot reach the backend. */
export function ConnBanner() {
  const { server } = useConnection();
  const live = useLiveState();
  if (server === 'online') return null;
  const last = live.devicesAt ? `Dữ liệu cuối lúc ${formatTime(live.devicesAt)}.` : 'Chưa có dữ liệu.';
  return (
    <div className="banner" role="status" data-state={server}>
      {server === 'offline' ? 'Mất kết nối máy chủ' : 'Đang kết nối lại với máy chủ…'}
      <small>{last} Điều khiển tạm khóa; lệnh chưa gửi sẽ không tự gửi lại.</small>
    </div>
  );
}
