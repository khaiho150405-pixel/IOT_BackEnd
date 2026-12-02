/** Environment history: data shapes and the pure helpers shared by the chart, the table and the tests. */

export type RangeKey = '24h' | '7d';

export interface HistoryPoint {
  at: string;
  temperature: number;
  humidity: number;
  temperatureMin: number;
  temperatureMax: number;
  humidityMin: number;
  humidityMax: number;
  samples: number;
}

export interface AlertLimits {
  enabled: boolean;
  temperatureHigh: number;
  temperatureLow: number;
  humidityHigh: number;
  humidityLow: number;
}

/** GET /api/devices/:id/history?range= */
export interface HistoryResponse {
  range: string;
  bucketMinutes: number;
  points: HistoryPoint[];
  settings?: AlertLimits;
}

export const RANGES: Record<RangeKey, { label: string; ms: number; bucketMinutes: number; tick: string }> = {
  '24h': { label: '24 giờ gần nhất', ms: 24 * 3_600_000, bucketMinutes: 5, tick: 'mỗi điểm 5 phút' },
  '7d': { label: '7 ngày gần nhất', ms: 7 * 24 * 3_600_000, bucketMinutes: 30, tick: 'mỗi điểm 30 phút' },
};

export type Quantity = 'temperature' | 'humidity';
export const QUANTITY: Record<Quantity, { label: string; unit: string; min: keyof HistoryPoint; max: keyof HistoryPoint; digits: number }> = {
  temperature: { label: 'Nhiệt độ', unit: '°C', min: 'temperatureMin', max: 'temperatureMax', digits: 1 },
  humidity: { label: 'Độ ẩm', unit: '%', min: 'humidityMin', max: 'humidityMax', digits: 0 },
};

/** Consecutive buckets; a new segment starts after a missing bucket (the chart leaves a gap there). */
export function segments(points: HistoryPoint[], bucketMinutes: number): HistoryPoint[][] {
  const out: HistoryPoint[][] = [];
  const step = bucketMinutes * 60_000;
  for (const point of points) {
    const current = out.at(-1);
    const previous = current?.at(-1);
    if (current && previous && Date.parse(point.at) - Date.parse(previous.at) <= step) current.push(point);
    else out.push([point]);
  }
  return out;
}

export interface Gap { from: number; to: number }

/**
 * Stretches without samples inside the window: between two segments, and before the first or
 * after the last point when that is longer than one bucket.
 */
export function gaps(points: HistoryPoint[], bucketMinutes: number, windowFrom: number, windowTo: number): Gap[] {
  const step = bucketMinutes * 60_000;
  const list: Gap[] = [];
  const times = points.map(p => Date.parse(p.at));
  const first = times[0], lastStart = times.at(-1);
  if (first === undefined || lastStart === undefined) return [{ from: windowFrom, to: windowTo }];
  if (first - windowFrom > step) list.push({ from: windowFrom, to: first });
  times.forEach((next, i) => {
    const previous = times[i - 1];
    if (previous !== undefined && next > previous + step) list.push({ from: previous + step, to: next });
  });
  const last = lastStart + step;
  if (windowTo - last > step) list.push({ from: last, to: windowTo });
  return list;
}

/** Gaps between points only (what the chart, table and CSV must agree on). */
export function innerGapCount(points: HistoryPoint[], bucketMinutes: number): number {
  return Math.max(0, segments(points, bucketMinutes).length - 1);
}

export interface Summary { average: number; min: number; max: number; samples: number }

/** Weighted average over the range and overall min/max, as the backend weights its buckets. */
export function summarize(points: HistoryPoint[], quantity: Quantity): Summary | null {
  if (!points.length) return null;
  const q = QUANTITY[quantity];
  const weight = (p: HistoryPoint) => p.samples || 1;
  const total = points.reduce((sum, p) => sum + weight(p), 0);
  return {
    average: points.reduce((sum, p) => sum + p[quantity] * weight(p), 0) / total,
    min: Math.min(...points.map(p => p[q.min] as number)),
    max: Math.max(...points.map(p => p[q.max] as number)),
    samples: points.reduce((sum, p) => sum + p.samples, 0),
  };
}

/** Rounded axis bounds that contain the data and the alert limits, with a little headroom. */
export function axisBounds(values: number[], step: number): [number, number] {
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return [0, step];
  let low = Math.floor(Math.min(...finite) / step) * step;
  let high = Math.ceil(Math.max(...finite) / step) * step;
  if (high === low) { low -= step; high += step; }
  return [low, high];
}

/** File name from Content-Disposition, or a sensible default. */
export function csvFileName(disposition: string | null, range: RangeKey): string {
  const match = /filename="?([^";]+)"?/i.exec(disposition ?? '');
  return match?.[1] ?? `moi-truong-${range}.csv`;
}
