/**
 * Local time of the room (Asia/Ho_Chi_Minh, UTC+7 without daylight saving) for previews.
 * Same rule as backend/src/web/schedules/next-run.ts; the backend stays the authority.
 */
export const TIMEZONE = 'Asia/Ho_Chi_Minh';
const OFFSET_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;

export interface Spec { time: string; days: number[]; date: string | null }

export const WEEKDAYS = [
  { day: 1, short: 'T2', long: 'Thứ Hai' }, { day: 2, short: 'T3', long: 'Thứ Ba' }, { day: 3, short: 'T4', long: 'Thứ Tư' },
  { day: 4, short: 'T5', long: 'Thứ Năm' }, { day: 5, short: 'T6', long: 'Thứ Sáu' }, { day: 6, short: 'T7', long: 'Thứ Bảy' },
  { day: 0, short: 'CN', long: 'Chủ nhật' },
];

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parts(ms: number) {
  const d = new Date(ms + OFFSET_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay() };
}

function instant(year: number, month: number, day: number, time: string) {
  const [, hh, mm] = TIME.exec(time) ?? [];
  return Date.UTC(year, month - 1, day, Number(hh), Number(mm)) - OFFSET_MS;
}

export function localDate(ms: number): string {
  const p = parts(ms);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** First run strictly after `afterMs`, null when a one-time schedule is past or the input is incomplete. */
export function nextRun(spec: Spec, afterMs: number): number | null {
  if (!TIME.test(spec.time)) return null;
  if (!spec.days.length) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(spec.date ?? '');
    if (!match) return null;
    const at = instant(Number(match[1]), Number(match[2]), Number(match[3]), spec.time);
    return at > afterMs ? at : null;
  }
  for (let i = 0; i <= 7; i++) {
    const p = parts(afterMs + i * DAY_MS);
    if (!spec.days.includes(p.weekday)) continue;
    const at = instant(p.year, p.month, p.day, spec.time);
    if (at > afterMs) return at;
  }
  return null;
}

/** Today if "HH:MM" is still ahead, otherwise tomorrow (default date of a one-time schedule). */
export function defaultDate(time: string, nowMs: number): string {
  const p = parts(nowMs);
  const today = TIME.test(time) ? instant(p.year, p.month, p.day, time) : nowMs;
  return localDate(today > nowMs ? today : today + DAY_MS);
}

const whenFormat = new Intl.DateTimeFormat('vi-VN', {
  timeZone: TIMEZONE, weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});

/** "07:00 Thứ Hai, 04/01" in the room's time zone, whatever the phone's zone is. */
export function formatWhen(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : whenFormat.format(date);
}

export function daysText(days: number[], date: string | null): string {
  if (!days.length) return date ? `Một lần, ngày ${date.split('-').reverse().join('/')}` : 'Một lần';
  if (days.length === 7) return 'Hằng ngày';
  return WEEKDAYS.filter(w => days.includes(w.day)).map(w => w.long).join(', ');
}

/** "4 phút 05 giây" left until `dueMs`. */
export function remaining(dueMs: number, nowMs: number): string {
  const total = Math.max(0, Math.round((dueMs - nowMs) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h) return `${h} giờ ${String(m).padStart(2, '0')} phút`;
  return `${m} phút ${String(s).padStart(2, '0')} giây`;
}
