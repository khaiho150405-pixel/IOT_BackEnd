/**
 * The shared Vietnamese labels of Nhật ký (LG3): action codes, assistant intents and the English
 * error messages the gateway/music code writes into audit details. The API and the CSV both use
 * them; the stored rows keep the raw codes and messages (machine-readable, matched by code).
 * frontend/src/features/logs/labels.ts keeps a copy; its unit test checks both stay equal.
 * No imports: the frontend test loads this file as it is.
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

/** Alert kinds of the sensor monitor ("alert:<kind>" and "alert:<kind>:clear" audit codes). */
export const ALERT_KINDS = ['temperature_high', 'temperature_low', 'humidity_high', 'humidity_low', 'offline'] as const;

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
/** A typed or spoken command's audit detail ends with " -> <intent>" (before an optional " req=…"). */
const INTENT_ARROW = / -> ([a-z_]+)(?=$|\s)/g;

/** Vietnamese label of an action code, or null when this table does not know it ("Khác"). */
export function actionLabel(code: string): string | null {
  const direct = ACTION_LABELS[code];
  if (direct) return direct;
  const alert = /^alert:([a-z_]+?)(:clear)?$/.exec(code);
  const kind = alert && alert[1] !== 'settings' ? ACTION_LABELS[alert[1] ?? ''] : undefined;
  return alert && kind ? `${alert[2] ? 'Hết cảnh báo' : 'Cảnh báo'} ${lowerFirst(kind)}` : null;
}

/** Every code actionLabel knows (search by label). */
export const KNOWN_ACTION_CODES: readonly string[] = [
  ...Object.keys(ACTION_LABELS), ...ALERT_KINDS.flatMap(kind => [`alert:${kind}`, `alert:${kind}:clear`]),
];

/** "led_on" → "Bật đèn"; an intent this table does not know stays as it is, marked "(Khác)". */
export function intentText(intent: string): string {
  return INTENT_LABELS[intent] ?? `${intent} (Khác)`;
}

/**
 * An audit detail as the owner reads it: "Bật đèn giúp mình -> led_on" → "Bật đèn giúp mình → Bật đèn",
 * "LED acknowledgement timed out req=…" → "ESP32 không xác nhận lệnh đèn (quá thời gian) req=…".
 * Anything else is kept as it is (already Vietnamese, or the user's own words).
 */
export function detailText(detail: string): string;
export function detailText(detail: string | null | undefined): string | null;
export function detailText(detail: string | null | undefined): string | null {
  if (!detail) return detail ?? null;
  let text = detail.replace(INTENT_ARROW, (_match, intent: string) => ` → ${intentText(intent)}`);
  for (const [pattern, vi] of PHRASES) text = text.replace(pattern, (_match, lead: string) => `${lead}${vi}`);
  return text;
}
