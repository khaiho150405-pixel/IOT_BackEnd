import type { RuleAction, RuleCondition, RunResult } from './data';

const DAY_NAMES = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const comma = (value: number) => String(value).replace('.', ',');

/** The preview sentence before saving (the backend keeps its own summary for saved rules). */
export function conditionText(c: RuleCondition): string {
  if (c.type === 'sensor') {
    const unit = c.quantity === 'temperature' ? '°C' : '%';
    return `${c.quantity === 'temperature' ? 'nhiệt độ' : 'độ ẩm'} ${c.operator === '>' ? 'vượt' : 'dưới'} ${comma(c.threshold)} ${unit}` +
      (c.holdSeconds ? ` liên tục ${c.holdSeconds} giây` : '');
  }
  if (c.type === 'time') {
    const days = c.days.length && c.days.length < 7 ? ` (${[...c.days].sort().map(d => DAY_NAMES[d]).join(', ')})` : ' mỗi ngày';
    return `đến ${c.time}${days}`;
  }
  return c.to === 'offline' ? 'ESP32 mất kết nối' : 'ESP32 kết nối lại';
}

export function actionText(a: RuleAction): string {
  if (a.type === 'led') return a.enabled ? 'bật đèn' : 'tắt đèn';
  if (a.type === 'speak') return `ESP32 nói "${a.text.trim()}"`;
  return `gửi thông báo "${a.message.trim()}"`;
}

export const ruleSentence = (c: RuleCondition, a: RuleAction) => `Nếu ${conditionText(c)} thì ${actionText(a)}.`;

export const RESULT: Record<RunResult, { icon: string; label: string; tone: 'ok' | 'warn' | 'err' | 'off' }> = {
  ok: { icon: '✓', label: 'Đã chạy', tone: 'ok' },
  running: { icon: '…', label: 'Đang chạy', tone: 'warn' },
  unconfirmed: { icon: '!', label: 'Chưa xác nhận', tone: 'warn' },
  failed: { icon: '×', label: 'Lỗi', tone: 'err' },
  skipped: { icon: '⊘', label: 'Bỏ qua', tone: 'off' },
};

/** Client-side checks with the backend's limits, so the preview says what is wrong before sending. */
export function conditionProblem(c: RuleCondition): string | null {
  if (c.type === 'sensor') {
    const [min, max] = c.quantity === 'temperature' ? [-40, 80] : [0, 100];
    if (!Number.isFinite(c.threshold) || c.threshold < min || c.threshold > max) return `Ngưỡng phải từ ${min} đến ${max}.`;
    if (!Number.isInteger(c.holdSeconds) || c.holdSeconds < 0 || c.holdSeconds > 3600) return 'Thời gian giữ từ 0 đến 3600 giây.';
  }
  if (c.type === 'time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(c.time)) return 'Chọn giờ.';
  return null;
}

export function actionProblem(a: RuleAction): string | null {
  const text = a.type === 'speak' ? a.text : a.type === 'notify' ? a.message : null;
  if (text === null) return null;
  if (!text.trim()) return a.type === 'speak' ? 'Nhập câu ESP32 sẽ nói.' : 'Nhập nội dung thông báo.';
  if (text.trim().length > 200) return 'Tối đa 200 ký tự.';
  return null;
}
