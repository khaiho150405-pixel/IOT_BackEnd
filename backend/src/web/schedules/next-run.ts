/**
 * When a light schedule runs next. Pure functions, no clock of their own: the caller passes
 * "now" (WebClock in the app, fixed numbers in tests).
 *
 * Times are local to Asia/Ho_Chi_Minh, which has been UTC+7 with no daylight saving since 1975,
 * so a fixed offset is exact and needs no time-zone database.
 */
export const SCHEDULE_TIMEZONE = 'Asia/Ho_Chi_Minh';
const OFFSET_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;

export interface ScheduleSpec {
  /** Local "HH:MM". */
  time: string;
  /** Weekdays to repeat on, 0 = Sunday … 6 = Saturday. Empty: once, on `date`. */
  days: number[];
  /** Local "YYYY-MM-DD" for a one-time schedule; null when it repeats. */
  date: string | null;
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Local calendar fields of an instant. */
export function localParts(ms: number) {
  const shifted = new Date(ms + OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(), minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
}

/** The instant of a local date and "HH:MM". */
export function localInstant(year: number, month: number, day: number, time: string): number {
  const [, hh, mm] = TIME.exec(time) ?? [];
  return Date.UTC(year, month - 1, day, Number(hh), Number(mm)) - OFFSET_MS;
}

/** Local "YYYY-MM-DD" of an instant. */
export function localDate(ms: number): string {
  const p = localParts(ms);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** First run strictly after `afterMs`, or null when a one-time schedule is already past. */
export function nextRun(spec: ScheduleSpec, afterMs: number): number | null {
  if (!spec.days.length) {
    const [, y, m, d] = DATE.exec(spec.date ?? '') ?? [];
    if (!y) return null;
    const at = localInstant(Number(y), Number(m), Number(d), spec.time);
    return at > afterMs ? at : null;
  }
  // Today and the next 7 days cover every weekday, including today's later slot a week on.
  for (let i = 0; i <= 7; i++) {
    const p = localParts(afterMs + i * DAY_MS);
    if (!spec.days.includes(p.weekday)) continue;
    const at = localInstant(p.year, p.month, p.day, spec.time);
    if (at > afterMs) return at;
  }
  return null;
}

/** The next local date on which "HH:MM" is still ahead (for a one-time schedule without a date). */
export function nextDateFor(time: string, nowMs: number): string {
  const p = localParts(nowMs);
  const today = localInstant(p.year, p.month, p.day, time);
  return localDate(today > nowMs ? today : today + DAY_MS);
}

/** Checks a spec from a request; returns the Vietnamese reason when it is not valid. */
export function specProblem(spec: { time?: unknown; days?: unknown; date?: unknown }): string | null {
  if (typeof spec.time !== 'string' || !TIME.test(spec.time)) return 'Giờ phải có dạng HH:MM (00:00 đến 23:59).';
  if (!Array.isArray(spec.days) || spec.days.some(d => !Number.isInteger(d) || d < 0 || d > 6) || new Set(spec.days).size !== spec.days.length)
    return 'Ngày lặp phải là các thứ khác nhau từ 0 (Chủ nhật) đến 6 (Thứ bảy).';
  if (spec.date !== null && spec.date !== undefined) {
    const match = typeof spec.date === 'string' ? DATE.exec(spec.date) : null;
    if (!match) return 'Ngày phải có dạng YYYY-MM-DD.';
    const check = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    if (check.getUTCMonth() !== Number(match[2]) - 1 || check.getUTCDate() !== Number(match[3])) return 'Ngày không có thật.';
  }
  return null;
}
