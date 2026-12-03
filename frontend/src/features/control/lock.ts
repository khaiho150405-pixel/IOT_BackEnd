import type { Connection, DeviceView } from '../../api/types';

/**
 * Why a control is switched off, in words, or null when it may be used. Each cause has its own
 * sentence (PLAN DK): no server, board offline or unknown, board busy, no right to control.
 */
export function controlLock(connection: Connection, device: DeviceView, right: 'control' | 'chat' = 'control'): string | null {
  if (right === 'control' ? !device.canControl : !device.canChat) return 'Tài khoản này chỉ được xem, không có quyền điều khiển.';
  if (connection.server === 'offline') return 'Mất kết nối máy chủ: điều khiển tạm khóa, lệnh sẽ không tự gửi lại.';
  if (connection.server === 'reconnecting') return 'Đang kết nối lại với máy chủ: điều khiển tạm khóa.';
  if (connection.device.state === 'offline') return 'ESP32 đang ngoại tuyến: chưa gửi được lệnh.';
  if (connection.device.state === 'unknown') return 'Chưa rõ trạng thái ESP32: điều khiển tạm khóa.';
  if (device.busy || device.playing) return device.playing
    ? 'ESP32 đang phát nhạc: dừng nhạc trước khi dùng điều khiển khác.'
    : 'ESP32 đang bận với lượt giọng nói. Đợi giây lát.';
  return null;
}
