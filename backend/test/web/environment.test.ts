import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { AuthService } from '../../src/auth/auth.service';
import { SensorMonitor } from '../../src/aiot/sensor-monitor';
import { EnvironmentController } from '../../src/web/environment/environment.controller';
import { CSV_HEADER, historyCsv } from '../../src/web/environment/csv';
import { environmentFixture, fixtureBase, FIXTURE_DEVICE, FIXTURE_EXTREME } from '../../src/web/environment/fixture';
import { EnvironmentFixtureLoader } from '../../src/web/environment/fixture-loader';
import { DatabaseService } from '../../src/web/db/database.service';

process.env.AUTH_DB_FILE = ':memory:';
delete process.env.DATABASE_URL;
delete process.env.OWNER_USERNAME;

const HOUR = 3_600_000;

async function setup(t: test.TestContext) {
  const auth = new AuthService();
  await auth.ready();
  const monitor = new SensorMonitor(auth);
  await monitor.onModuleInit();
  t.after(async () => { await monitor.onModuleDestroy(); await auth.onModuleDestroy(); });
  return { auth, monitor };
}

function parseCsv(text: string) {
  assert.equal(text.charCodeAt(0), 0xfeff, 'UTF-8 BOM for Excel');
  const [header, ...lines] = text.slice(1).trim().split('\r\n');
  assert.equal(header, CSV_HEADER.join(','));
  return lines.map(line => { const c = line.split(','); return { at: c[0], samples: +c[1], t: [+c[2], +c[3], +c[4]], h: [+c[5], +c[6], +c[7]] }; });
}

const gaps = (points: { at: string }[], bucketMinutes: number) =>
  points.slice(1).filter((p, i) => Date.parse(p.at) - Date.parse(points[i].at) > bucketMinutes * 60_000).length;

test('fixture: CSV has exactly the buckets of the history API (count, times, min/max/average, gaps)', async t => {
  const { auth, monitor } = await setup(t);
  const now = Date.now();
  const { db } = await auth.storage();
  const rows = environmentFixture(now);
  for (let i = 0; i < rows.length; i += 250) await db.getRepository('SensorReading').insert(rows.slice(i, i + 250));
  const controller = new EnvironmentController(monitor);
  const headers: Record<string, string> = {};
  const response = { setHeader: (k: string, v: string) => { headers[k] = v; } };

  for (const [range, bucket, expectedGaps] of [['24h', 5, 1], ['7d', 30, 3]] as const) {
    const history = await monitor.history(FIXTURE_DEVICE.id, range, now);
    assert.equal(history.bucketMinutes, bucket);
    const csv = parseCsv(await controller.csv(FIXTURE_DEVICE.id, range, response));
    assert.equal(csv.length, history.points.length, `${range}: same number of points`);
    assert.ok(csv.length > 100);
    csv.forEach((row, i) => {
      const p = history.points[i];
      assert.deepEqual([row.at, row.samples, ...row.t, ...row.h],
        [p.at, p.samples, p.temperature, p.temperatureMin, p.temperatureMax, p.humidity, p.humidityMin, p.humidityMax]);
    });
    assert.equal(gaps(history.points, bucket), expectedGaps, `${range}: visible gaps`);
    assert.equal(Math.max(...csv.map(r => r.t[2])), FIXTURE_EXTREME.temperatureMax);
    assert.equal(Math.min(...csv.map(r => r.t[1])), FIXTURE_EXTREME.temperatureMin);
    assert.equal(Math.max(...csv.map(r => r.h[2])), FIXTURE_EXTREME.humidityMax);
    assert.equal(Math.min(...csv.map(r => r.h[1])), FIXTURE_EXTREME.humidityMin);
    assert.match(headers['Content-Type'], /text\/csv; charset=utf-8/);
    assert.match(headers['Content-Disposition'], new RegExp(`moi-truong-${range}-`));
  }
  // Weighted averages: a 30-minute bucket of six equal-weight rows is their mean.
  const week = await monitor.history(FIXTURE_DEVICE.id, '7d', now);
  const full = week.points.find(p => p.samples === 900)!;
  const members = rows.filter(r => Math.floor(r.at.getTime() / 1_800_000) * 1_800_000 === Date.parse(full.at));
  assert.equal(full.temperature, Math.round(members.reduce((s, r) => s + r.temperature, 0) / members.length * 100) / 100);

  // The 24 h window edge falls in an empty stretch: an hour later the edge bucket set is unchanged.
  const later = await monitor.history(FIXTURE_DEVICE.id, '24h', now + 30 * 60_000);
  assert.equal(later.points[0].at, (await monitor.history(FIXTURE_DEVICE.id, '24h', now)).points[0].at);
  assert.ok(Date.parse(later.points[0].at) >= fixtureBase(now) - 23 * HOUR);

  await assert.rejects(controller.csv(FIXTURE_DEVICE.id, '2y', response), /range/);
  assert.equal(historyCsv([]), `﻿${CSV_HEADER.join(',')}\r\n`, 'no samples: header only');
});

test('fixture loader: only with AIOT_E2E=1; seeds with AIOT_E2E_ENV_FIXTURE=1, removes it otherwise', async t => {
  const { auth, monitor } = await setup(t);
  const loader = new EnvironmentFixtureLoader(new DatabaseService(auth));
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  const count = async () => (await monitor.history(FIXTURE_DEVICE.id, '7d')).points.length;

  delete process.env.AIOT_E2E; process.env.AIOT_E2E_ENV_FIXTURE = '1';
  await loader.onApplicationBootstrap();
  assert.equal(await count(), 0, 'normal run: nothing');
  process.env.AIOT_E2E = '1';
  await loader.onApplicationBootstrap();
  assert.ok(await count() > 200);
  assert.equal((await auth.listDevices()).find(d => d.id === FIXTURE_DEVICE.id)?.name, FIXTURE_DEVICE.name);
  delete process.env.AIOT_E2E_ENV_FIXTURE;
  await loader.onApplicationBootstrap();
  assert.equal(await count(), 0);
  assert.equal((await auth.listDevices()).some(d => d.id === FIXTURE_DEVICE.id), false);
});
