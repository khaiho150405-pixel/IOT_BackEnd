import type { SensorReading } from '../../auth/entities';

/**
 * Known sensor history for tests (unit and e2e): one row per 5 minutes over the last 7 days.
 * - no rows in (base − 26 h, base − 23 h]: the 24 h window edge never cuts through data, so the
 *   chart, the table and the CSV fetched a little later have exactly the same buckets;
 * - visible gaps: (base − 10 h, base − 8 h] (24 h and 7 d views) and (base − 4 d − 6 h, base − 4 d] (7 d);
 *   the 7 d view also shows the first one: 3 gaps in 7 d, 1 in 24 h;
 * - one extreme reading at base − 3 h: max 34.2 °C / 92 %, min 18.6 °C / 28 %.
 * base = the start of the current 5-minute slot. The first row is 2 h inside the 7 d window.
 */
export const FIXTURE_DEVICE = { id: 'FIXTURE:ENV', name: 'Phòng mẫu (dữ liệu thử)' };
export const FIXTURE_EXTREME = { temperatureMax: 34.2, temperatureMin: 18.6, humidityMax: 92, humidityMin: 28 };

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, STEP = 5 * MIN;
const round1 = (v: number) => Math.round(v * 10) / 10;

export function fixtureBase(now: number) { return Math.floor(now / STEP) * STEP; }

export function inFixtureGap(at: number, base: number) {
  const gaps: [number, number][] = [[base - 26 * HOUR, base - 23 * HOUR], [base - 10 * HOUR, base - 8 * HOUR], [base - 4 * DAY - 6 * HOUR, base - 4 * DAY]];
  return gaps.some(([from, to]) => at > from && at <= to);
}

export function environmentFixture(now: number, deviceId = FIXTURE_DEVICE.id): SensorReading[] {
  const base = fixtureBase(now);
  const rows: SensorReading[] = [];
  for (let at = base - 7 * DAY + 2 * HOUR; at <= base - STEP; at += STEP) {
    if (inFixtureGap(at, base)) continue;
    const i = Math.round((at - base) / STEP);
    const temperature = round1(25 + 3 * Math.sin((2 * Math.PI * i) / 288));
    const humidity = round1(60 + 10 * Math.cos((2 * Math.PI * i) / 288));
    const extreme = at === base - 3 * HOUR;
    rows.push({
      id: `${deviceId}:${at}`, deviceId, at: new Date(at), temperature, humidity,
      temperatureMin: extreme ? FIXTURE_EXTREME.temperatureMin : round1(temperature - 0.4),
      temperatureMax: extreme ? FIXTURE_EXTREME.temperatureMax : round1(temperature + 0.6),
      humidityMin: extreme ? FIXTURE_EXTREME.humidityMin : round1(humidity - 1),
      humidityMax: extreme ? FIXTURE_EXTREME.humidityMax : round1(humidity + 1.5),
      samples: 150,
    });
  }
  return rows;
}
