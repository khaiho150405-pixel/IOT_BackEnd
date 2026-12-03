import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { join } from 'node:path';
import { AuthService } from '../../src/auth/auth.service';
import { TimerStore } from '../../src/aiot/timers';
import { DatabaseService } from '../../src/web/db/database.service';
import { isDemoMode } from '../../src/web/demo/demo-mode';
import { DemoController } from '../../src/web/demo/demo.controller';
import { DemoSeeder } from '../../src/web/demo/demo-seeder';
import { DEMO_DEVICE, demoAlerts, demoConversations, demoGaps, demoRule, demoSchedules, demoSensorHistory } from '../../src/web/demo/seed';
import { RuleInput } from '../../src/web/rules/schema';

process.env.AUTH_DB_FILE = ':memory:';
delete process.env.DATABASE_URL;
delete process.env.OWNER_USERNAME;

const HOUR = 3_600_000, DAY = 24 * HOUR;

test('demo mode needs AIOT_DEMO=1 and a database inside a ".demo" folder (never the real backend/data)', () => {
  const demoDir = join('F:', 'code', 'backend', '.demo', 'data');
  assert.equal(isDemoMode(demoDir, { AIOT_DEMO: '1' }), true);
  assert.equal(isDemoMode(demoDir, {}), false);
  assert.equal(isDemoMode(join('F:', 'code', 'backend', 'data'), { AIOT_DEMO: '1' }), false);
  assert.equal(isDemoMode(join('F:', 'code', 'backend', 'demo-data'), { AIOT_DEMO: '1' }), false);
  assert.equal(isDemoMode(undefined, { AIOT_DEMO: '1' }), false);
});

test('sample data: 7 days of plausible readings with gaps, 15 turns, 2 schedules, 1 valid rule, closed alerts', () => {
  const now = Date.parse('2026-12-03T09:00:00+07:00');
  const rows = demoSensorHistory(now);
  assert.deepEqual(demoSensorHistory(now), rows, 'deterministic');
  assert.ok(rows.length > 1800 && rows.length < 2016, `${rows.length} rows`);
  assert.ok(rows[0].at.getTime() > now - 7 * DAY && rows.at(-1)!.at.getTime() < now);
  for (const row of rows) {
    assert.ok(row.temperature > 22 && row.temperature < 35 && row.humidity > 50 && row.humidity < 96, JSON.stringify(row));
    assert.ok(row.temperatureMin <= row.temperature && row.temperature <= row.temperatureMax);
    assert.ok(row.humidityMin <= row.humidity && row.humidity <= row.humidityMax);
  }
  const base = Math.floor(now / 300_000) * 300_000;
  for (const [from, to] of demoGaps(base)) assert.ok(!rows.some(r => r.at.getTime() > from && r.at.getTime() <= to));
  assert.ok(rows.at(-1)!.humidity > 84, 'the last hours lead to the humid air the simulated board reports');

  const turns = demoConversations(now);
  assert.equal(turns.length, 15);
  assert.ok(turns.some(t => t.source === 'mic') && turns.some(t => t.source === 'keyboard'));
  assert.ok(turns.every(t => t.deviceId === DEMO_DEVICE.id && t.createdAt.getTime() < now && t.intent && t.totalMs! > 0));
  assert.ok(turns.filter(t => t.source === 'mic').every(t => t.asrMs! > 0));
  assert.ok(turns.filter(t => t.source === 'keyboard').every(t => t.asrMs === null));

  const { schedules, runs } = demoSchedules(now);
  assert.equal(schedules.length, 2);
  assert.ok(schedules.every(s => s.nextRunAt!.getTime() > now && s.enabled));
  assert.ok(runs.length >= 2 && runs.every(r => r.dueAt.getTime() < now && r.result === 'ok'));

  const { rule } = demoRule(now);
  assert.ok(RuleInput.safeParse({ condition: JSON.parse(rule.condition), action: JSON.parse(rule.action) }).success);
  const alerts = demoAlerts(now);
  assert.ok(alerts.length >= 3 && alerts.every(a => a.state === 'closed' && a.closedAt!.getTime() <= now));
});

test('the seeder fills an empty database once and keeps it on later starts; timers when none is left', async t => {
  const auth = new AuthService();
  await auth.ready();
  t.after(() => auth.onModuleDestroy());
  const timers = new TimerStore();
  const database = new DatabaseService(auth);
  const seeder = new DemoSeeder(database, { timers } as never);
  const now = Date.now();
  assert.equal(await seeder.seed(now), true);
  assert.equal(await seeder.seed(now), false, 'not twice');
  const { db } = await auth.storage();
  const count = (entity: string) => db.getRepository(entity).count({ where: { deviceId: DEMO_DEVICE.id } });
  assert.equal(await count('ChatLog'), 15);
  assert.equal(await count('WebSchedule'), 2);
  assert.equal(await count('WebRule'), 1);
  assert.ok(await count('SensorReading') > 1800);
  assert.equal((await db.getRepository('Device').findOneBy({ id: DEMO_DEVICE.id }))?.name, DEMO_DEVICE.name);

  seeder.timers(now);
  seeder.timers(now);
  assert.equal(timers.list(DEMO_DEVICE.id).length, 2);
  t.after(() => timers.cancel(DEMO_DEVICE.id, 'all'));

  // Not a demo (memory database, no ".demo" folder): the start-up hook writes nothing, the banner is off.
  const other = new DemoSeeder(database, { timers: new TimerStore() } as never);
  process.env.AIOT_DEMO = '1';
  t.after(() => { delete process.env.AIOT_DEMO; });
  await other.onApplicationBootstrap();
  assert.deepEqual(await new DemoController(database).mode(), { demo: false });
});
