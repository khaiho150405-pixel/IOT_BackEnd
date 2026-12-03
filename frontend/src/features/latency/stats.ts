/** Latency figures of the measuring mode (/app/?do-tre=1). Pure, so the unit tests need no browser. */

export const MIN_EVENTS = 30;
/** Live target on the LAN (SPEC 8 "Độ trễ hiển thị"). */
export const TARGET_P95_MS = 1500;

/** Nearest-rank percentile (p in 0..100) of the values; null when there are none. */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1]!;
}

export type DisplayKind = 'sample' | 'ack';

export interface DisplayEvent { kind: DisplayKind; ms: number }

export interface Summary {
  count: number;
  ready: boolean;
  p50: number | null;
  p95: number | null;
  max: number | null;
  byKind: Record<DisplayKind, number>;
}

export function summarize(events: DisplayEvent[]): Summary {
  const values = events.map(event => event.ms);
  return {
    count: events.length, ready: events.length >= MIN_EVENTS,
    p50: percentile(values, 50), p95: percentile(values, 95), max: values.length ? Math.max(...values) : null,
    byKind: { sample: events.filter(e => e.kind === 'sample').length, ack: events.filter(e => e.kind === 'ack').length },
  };
}

export const formatMs = (ms: number | null) => ms === null ? '—' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2).replace('.', ',')} s`;
