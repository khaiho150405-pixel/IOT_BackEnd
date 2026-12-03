/**
 * The labels of Nhật ký: action codes (LG2), assistant intents and English gateway messages (LG3).
 * Codes come from the backend audit trail (auth, web routes, device control, voice, MQTT, sensor
 * alerts), schedule runs, rule runs, alert events and device events. A code that is not here is
 * shown as it is, marked "Khác". The backend keeps the shared copy (backend/src/web/logs/labels.ts,
 * used by the API and the CSV); labels.test.ts checks both tables stay equal.
 */
export const ACTION_LABELS: Record<string, string> = {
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

/** What the assistant understood (DecisionValue['intent'] in aiot.service.ts). */
export const INTENT_LABELS: Record<string, string> = {
  led_on: 'Bật đèn', led_off: 'Tắt đèn', led_style: 'Đổi màu đèn', music_play: 'Phát nhạc', music_stop: 'Dừng nhạc',
  chat: 'Trò chuyện', environment: 'Xem nhiệt độ, độ ẩm', time: 'Xem giờ, ngày', weather: 'Xem thời tiết',
  schedule: 'Hẹn giờ, nhắc việc', briefing: 'Bản tin trong ngày', ignore: 'Bỏ qua (không phải lệnh)',
};

/**
 * English messages of the gateway and the music library that reach a detail (a failed LED command,
 * song, stop or typed command; a schedule or rule failure; a WebSocket close reason). Matched at
 * the start of the detail or after ": ".
 */
export const DETAIL_TEXTS: ReadonlyArray<readonly [string, string]> = [
  ['LED acknowledgement timed out', 'ESP32 không xác nhận lệnh đèn (quá thời gian)'],
  ['LED acknowledgement mismatch', 'ESP32 xác nhận sai lệnh đèn'],
  ['Device rejected command', 'ESP32 từ chối lệnh'],
  ['Device disconnected', 'ESP32 mất kết nối'],
  ['Device network too slow', 'Mạng tới ESP32 quá chậm'],
  ['Audio network too slow', 'Mạng tới ESP32 quá chậm để gửi âm thanh'],
  ['DEVICE_OFFLINE', 'ESP32 đang ngoại tuyến'],
  ['DEVICE_BUSY', 'ESP32 đang bận'],
  ['TURN_FAILED', 'AI chưa xử lý được câu này'],
  ['TRACK_NOT_FOUND', 'Bài hát không có trong thư viện'],
  ['Track not in music catalog', 'Bài hát không có trong thư viện'],
  ['Track too large (max 100 MB)', 'Bài nhạc quá lớn (tối đa 100 MB)'],
  ['Invalid music path', 'Đường dẫn bài nhạc không hợp lệ'],
  ['Convert WAV music to mono PCM16, 16000 Hz first', 'Tệp WAV phải là mono PCM16, 16000 Hz'],
  ['MP4 decoder script is missing from backend/scripts.', 'Thiếu script giải mã MP4 trong backend/scripts.'],
  ['MP4 decoding exceeded 30 seconds.', 'Giải mã MP4 quá 30 giây.'],
  ['MP4 track is longer than five minutes.', 'Bài MP4 dài quá năm phút.'],
  ['MP4 file has no valid audio track.', 'Tệp MP4 không có âm thanh hợp lệ.'],
  ['Could not start MP4 decoder', 'Không chạy được bộ giải mã MP4'],
  ['Could not decode MP4 audio', 'Không giải mã được âm thanh MP4'],
  ['Music library supports up to 100 tracks', 'Thư viện nhạc tối đa 100 bài'],
  ['Duplicate track IDs', 'Trùng mã bài hát'],
  ['Response deadline exceeded', 'Quá thời gian trả lời'],
  ['Interrupted', 'Bị ngắt giữa chừng'],
  ['Stopped', 'Đã dừng'],
  ['Timer due', 'Hẹn giờ đến lúc'],
  ['Rate limit', 'Gửi quá nhanh'],
  // Close reasons of the board's WebSocket (tab Thiết bị: "mã 1008 (sai giao thức): hello required").
  ['hello required', 'chưa gửi lời chào (hello)'],
  ['invalid message', 'tin nhắn không hợp lệ'],
  ['delivery failed', 'gửi dữ liệu thất bại'],
  // assistant:settings writes the new settings version.
  ['version', 'phiên bản'],
];

/** "Độ ẩm cao" → "độ ẩm cao"; an acronym ("ESP32 ngoại tuyến") keeps its case. */
const lowerFirst = (text: string) => text.charAt(1) === text.charAt(1).toUpperCase() ? text : text.charAt(0).toLowerCase() + text.slice(1);
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PHRASES = DETAIL_TEXTS.map(([en, vi]) => [new RegExp(`(^|: )${escapeRegExp(en)}(?=$|[\\s.:(])`, 'g'), vi] as const);
/** A typed or spoken command's detail ends with " -> <intent>" (before an optional " req=…"). */
const INTENT_ARROW = / -> ([a-z_]+)(?=$|\s)/g;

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

/** "led_on" → "Bật đèn"; an intent this table does not know stays as it is, marked "(Khác)". */
export function intentText(intent: string): string {
  return INTENT_LABELS[intent] ?? `${intent} (Khác)`;
}

/**
 * A detail as the owner reads it: "Bật đèn giúp mình -> led_on" → "Bật đèn giúp mình → Bật đèn",
 * "LED acknowledgement timed out" → "ESP32 không xác nhận lệnh đèn (quá thời gian)". The backend
 * already sends this text; applying it again changes nothing.
 */
export function detailText(detail: string): string {
  let text = detail.replace(INTENT_ARROW, (_match, intent: string) => ` → ${intentText(intent)}`);
  for (const [pattern, vi] of PHRASES) text = text.replace(pattern, (_match, lead: string) => `${lead}${vi}`);
  return text;
}
