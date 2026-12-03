/**
 * The one table of action codes shown in Nhật ký (LG2). Codes come from the backend audit trail
 * (auth, web routes, device control, voice, MQTT, sensor alerts), schedule runs, rule runs, alert
 * events and device events. A code that is not here is shown as it is, marked "Khác".
 */
const ACTION_LABELS: Record<string, string> = {
  // Lamp, music, assistant (web, app, voice, MQTT, schedules).
  'led:on': 'Bật đèn', 'led:off': 'Tắt đèn', led_on: 'Bật đèn', led_off: 'Tắt đèn', led: 'Đổi đèn', led_style: 'Đổi màu đèn',
  'music:play': 'Phát nhạc', 'music:stop': 'Dừng nhạc', music_play: 'Phát nhạc', music_stop: 'Dừng nhạc',
  chat: 'Gửi câu cho trợ lý', text: 'Gửi câu cho trợ lý', voice: 'Nói với trợ lý', say: 'Cho trợ lý nói',
  // Accounts and settings.
  'auth:login': 'Đăng nhập', 'auth:logout': 'Đăng xuất', 'auth:setup': 'Tạo tài khoản chủ', 'auth:password': 'Đổi mật khẩu',
  'user:create': 'Tạo tài khoản', 'user:update': 'Sửa tài khoản', 'user:delete': 'Xóa tài khoản',
  'room:create': 'Tạo phòng', 'room:update': 'Sửa phòng', 'room:delete': 'Xóa phòng', 'device:update': 'Sửa thiết bị',
  'push:subscribe': 'Bật thông báo đẩy', 'push:unsubscribe': 'Tắt thông báo đẩy',
  'alert:settings': 'Đổi ngưỡng cảnh báo', 'assistant:settings': 'Đổi cài đặt trợ lý',
  // Rights checked by the backend (a denied request carries the right it lacked).
  'device:view': 'Xem thiết bị', 'device:control': 'Điều khiển thiết bị', 'device:chat': 'Trò chuyện', 'device:manage': 'Quản lý thiết bị',
  'user:manage': 'Quản lý tài khoản', 'audit:view': 'Xem nhật ký', 'mqtt:publish': 'Gửi lệnh MQTT',
  // Schedules and rules.
  'schedule:run': 'Lịch chạy', rule: 'Luật chạy', 'rule:run': 'Luật chạy',
  // Device events (tab Thiết bị).
  connected: 'ESP32 kết nối', disconnected: 'ESP32 mất kết nối', ack_timeout: 'ESP32 không xác nhận lệnh', boot: 'ESP32 khởi động lại',
  // Alert kinds (alert events and the sensor monitor's audit rows "alert:<kind>", "alert:<kind>:clear").
  temperature_high: 'Nhiệt độ cao', temperature_low: 'Nhiệt độ thấp', humidity_high: 'Độ ẩm cao', humidity_low: 'Độ ẩm thấp',
  offline: 'ESP32 ngoại tuyến',
};

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

export interface ActionText {
  /** Vietnamese label, or the raw code when unknown. */
  label: string;
  /** False for a code this table does not know (the screen adds "Khác"). */
  known: boolean;
}

/** "alert:humidity_high" → "Cảnh báo độ ẩm cao"; "led:on" → "Bật đèn"; "xyz:abc" → { "xyz:abc", known: false }. */
export function actionText(code: string): ActionText {
  const direct = ACTION_LABELS[code];
  if (direct) return { label: direct, known: true };
  const alert = /^alert:([a-z_]+?)(:clear)?$/.exec(code);
  const kind = alert && ACTION_LABELS[alert[1]!];
  if (alert && kind && alert[1] !== 'settings') return { label: `${alert[2] ? 'Hết cảnh báo' : 'Cảnh báo'} ${lowerFirst(kind)}`, known: true };
  return { label: code, known: false };
}

/**
 * What a log line says. The backend writes its own label as the message; when it had none the
 * message is the raw code ("alert:humidity_high"): then this table's label (or "Khác") is shown.
 */
export function messageText(item: { message: string; action: string | null }): ActionText & { raw: boolean } {
  if (!item.action || item.message !== item.action) return { label: item.message, known: true, raw: false };
  return { ...actionText(item.action), raw: true };
}
