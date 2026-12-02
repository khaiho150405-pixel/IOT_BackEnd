import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Chart } from './Chart';
import type { HistoryPoint } from './series';
import { axisBounds, csvFileName, gaps, innerGapCount, segments, summarize } from './series';

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 1, 0, 0);
/** Known series: buckets of 5 min, a 20-minute hole after the 3rd point. */
const point = (minute: number, temperature: number, samples = 150): HistoryPoint => ({
  at: new Date(T0 + minute * MIN).toISOString(), temperature, humidity: 60 + minute / 5,
  temperatureMin: temperature - 0.5, temperatureMax: temperature + 0.5, humidityMin: 55, humidityMax: 70, samples,
});
const FIXTURE = [point(0, 25), point(5, 26), point(10, 27), point(35, 30, 50), point(40, 28)];

describe('environment series', () => {
  it('splits at missing buckets: lines never bridge a gap', () => {
    const parts = segments(FIXTURE, 5);
    expect(parts.map(p => p.length)).toEqual([3, 2]);
    expect(innerGapCount(FIXTURE, 5)).toBe(1);
    expect(innerGapCount([], 5)).toBe(0);
  });

  it('lists the gaps inside the window, including before the first and after the last point', () => {
    const from = T0 - 60 * MIN, to = T0 + 60 * MIN;
    expect(gaps(FIXTURE, 5, from, to)).toEqual([
      { from, to: T0 },
      { from: T0 + 15 * MIN, to: T0 + 35 * MIN },
      { from: T0 + 45 * MIN, to },
    ]);
    expect(gaps([], 5, from, to)).toEqual([{ from, to }]);
    expect(gaps(FIXTURE, 5, T0, T0 + 45 * MIN)).toHaveLength(1);
  });

  it('summarizes with the same sample weights as the backend', () => {
    const s = summarize(FIXTURE, 'temperature')!;
    expect(s.min).toBe(24.5);
    expect(s.max).toBe(30.5);
    expect(s.samples).toBe(650);
    expect(s.average).toBeCloseTo((25 * 150 + 26 * 150 + 27 * 150 + 30 * 50 + 28 * 150) / 650, 10);
    expect(summarize([], 'humidity')).toBeNull();
  });

  it('rounds axis bounds and reads the CSV file name', () => {
    expect(axisBounds([24.5, 30.5, 16, 33], 5)).toEqual([15, 35]);
    expect(axisBounds([20, 20], 5)).toEqual([15, 25]);
    expect(csvFileName('attachment; filename="moi-truong-7d-2026-12-02.csv"', '7d')).toBe('moi-truong-7d-2026-12-02.csv');
    expect(csvFileName(null, '24h')).toBe('moi-truong-24h.csv');
  });
});

describe('Chart', () => {
  it('draws one line per segment, hatches the gaps and the alert limits, and describes itself', () => {
    const { container, getByRole } = render(
      <Chart quantity="temperature" points={FIXTURE} bucketMinutes={5} from={T0 - 60 * MIN} to={T0 + 60 * MIN}
        limits={{ low: 16, high: 33 }} long={false} />);
    const svg = container.querySelector('svg')!;
    expect(svg.dataset.points).toBe('5');
    expect(svg.dataset.segments).toBe('2');
    expect(container.querySelectorAll('polyline')).toHaveLength(2);
    expect(container.querySelectorAll('polygon')).toHaveLength(2);
    expect(container.querySelectorAll('[data-gap]')).toHaveLength(3);
    expect(container.querySelectorAll('.env-limit')).toHaveLength(2);
    expect(getByRole('img', { name: /Biểu đồ nhiệt độ \(°C\)/ })).toBeTruthy();
    expect(container.textContent).toContain('ngưỡng 33,0 °C');
  });

  it('shows a lone bucket as a dot', () => {
    const { container } = render(<Chart quantity="humidity" points={[point(0, 25)]} bucketMinutes={5} from={T0} to={T0 + 60 * MIN} long />);
    expect(container.querySelectorAll('circle')).toHaveLength(1);
    expect(container.querySelectorAll('polyline')).toHaveLength(0);
  });
});
