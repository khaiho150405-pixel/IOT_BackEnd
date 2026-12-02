import './schedules.css';
import { useEffect, useState } from 'react';
import { useConnection, useDevices } from '../../api/services';
import type { Connection, DeviceView } from '../../api/types';
import { ScreenState, formatTime } from '../../ui';
import { useScheduleData } from './data';
import { ScheduleForm } from './ScheduleForm';
import { ScheduleList } from './ScheduleList';
import { TimersCard } from './TimersCard';

/** Changes need the server (the backend stores and runs them) and the control right; the board may be offline. */
function changeLock(connection: Connection, device: DeviceView): string | null {
  if (!device.canControl) return 'Tài khoản này chỉ được xem, không có quyền đặt hẹn hay lịch.';
  if (connection.server !== 'online') return 'Mất kết nối máy chủ: chưa gửi được thay đổi, sẽ không tự gửi lại.';
  return null;
}

function useNow(stepMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), stepMs); return () => clearInterval(timer); }, [stepMs]);
  return now;
}

function DeviceSchedules({ device }: { device: DeviceView }) {
  const connection = useConnection();
  const { data, error, reload } = useScheduleData(device.id);
  const now = useNow();
  const lock = changeLock(connection, device);
  const reloadNow = () => { void reload(); };

  if (!data) {
    if (error && error.code === 'FORBIDDEN') return <ScreenState kind="forbidden" hint="Tài khoản này không xem được lịch của thiết bị." />;
    if (error || connection.server === 'offline') return <ScreenState kind="disconnected" hint="Chưa tải được hẹn và lịch. Đang thử lại khi có kết nối." />;
    return <ScreenState kind="loading" />;
  }
  const serverNow = now + data.skewMs;
  return (
    <div className="stack">
      {connection.server !== 'online' && (
        <p className="error-text" role="status" data-testid="schedules-stale">
          Mất kết nối máy chủ. Danh sách dưới đây là bản lúc {formatTime(data.loadedAt)}; lịch đã lưu vẫn do máy chủ chạy.
        </p>
      )}
      {lock && connection.server === 'online' && <p className="muted">{lock}</p>}
      <div className="grid-2">
        <div className="stack">
          <TimersCard deviceId={device.id} timers={data.timers} now={now} lock={lock} onChanged={reloadNow} />
          <ScheduleForm deviceId={device.id} now={serverNow} lock={lock} onSaved={reloadNow} />
        </div>
        <div className="stack">
          <ScheduleList deviceId={device.id} schedules={data.schedules} runs={data.runs} lock={lock} onChanged={reloadNow} />
        </div>
      </div>
    </div>
  );
}

/** Màn Lịch: countdown timers and light schedules of the room's board. */
export function SchedulesPage() {
  const { devices, primary } = useDevices();
  return (
    <div className="stack">
      <h2>Hẹn giờ và lịch đèn</h2>
      {devices === null ? <ScreenState kind="loading" />
        : !primary ? <ScreenState kind="empty" title="Chưa có thiết bị" hint="Bật ESP32 để nó kết nối với máy chủ một lần." />
          : <DeviceSchedules key={primary.id} device={primary} />}
    </div>
  );
}
