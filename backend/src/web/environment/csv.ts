import type { HistoryPoint } from '../../aiot/sensor-monitor';

/** Header of the CSV export; one row per bucket of the chart, in the same order. */
export const CSV_HEADER = ['thoi_diem', 'so_mau', 'nhiet_do_tb', 'nhiet_do_min', 'nhiet_do_max', 'do_am_tb', 'do_am_min', 'do_am_max'];

/**
 * CSV of a history response: UTF-8 with BOM (Excel shows Vietnamese correctly), ISO time of the
 * bucket start, sample count, average/min/max of both values. Buckets without samples have no row:
 * the gaps are the same as on the chart. Numbers use a dot so every spreadsheet reads them.
 */
export function historyCsv(points: HistoryPoint[]): string {
  const rows = points.map(p => [p.at, p.samples, p.temperature, p.temperatureMin, p.temperatureMax,
    p.humidity, p.humidityMin, p.humidityMax].join(','));
  return `﻿${[CSV_HEADER.join(','), ...rows].join('\r\n')}\r\n`;
}
