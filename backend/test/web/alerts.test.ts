import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthService } from '../../src/auth/auth.service';
import { SensorMonitor } from '../../src/aiot/sensor-monitor';
import type { AiotGateway } from '../../src/aiot/aiot.gateway';
import { DatabaseService } from '../../src/web/db/database.service';
import { LiveEvents } from '../../src/web/live/live-events';
import { AlertsService, OFFLINE_MESSAGE } from '../../src/web/alerts/alerts.service';
import { NotificationService } from '../../src/web/alerts/notification.service';
import { AlertsController, decodeAlertCursor } from '../../src/web/alerts/alerts.controller';

const env = { ...process.env };
const S = 1000;
const T0 = Date.UTC(2026, 11, 2, 8, 0, 0);

function clean(t: test.TestContext) {
  t.after(() => { process.env = { ...env }; });
  delete process.env.DATABASE_URL; delete process.env.OWNER_USERNAME; delete process.env.AUTH_JWT_SECRET;
  for (const key of ['ALERTS_ENABLED', 'ALERT_TEMP_HIGH', 'ALERT_TEMP_LOW', 'ALERT_HUMIDITY_HIGH', 'ALERT_HUMIDITY_LOW', 'ALERT_HOLD_S'])
    delete process.env[key];
}

/** The real services around a fake gateway whose presence the test drives. */
async function boot(t: test.TestContext, file = ':memory:') {
  process.env.AUTH_DB_FILE = file;
  const auth = new AuthService();
  await auth.ready();
  const monitor = new SensorMonitor(auth);
  await monitor.onModuleInit();
  let presence: (deviceId: string, online: boolean) => void = () => {};
  const gateway = { onPresence(listener: typeof presence) { presence = listener; } } as unknown as AiotGateway;
  const database = new DatabaseService(auth);
  const events = new LiveEvents();
  const seen: Array<[string, string | null]> = [];
  events.subscribe(event => { if (event.type.startsWith('alert.')) seen.push([event.type, event.refId ?? null]); });
  const alerts = new AlertsService(monitor, gateway, database, new NotificationService(database, events), events);
  await alerts.onApplicationBootstrap();
  const stop = async () => { await alerts.idle(); await monitor.onModuleDestroy(); await auth.onModuleDestroy(); };
  t.after(stop);
  const list = async (deviceId = 'esp-1') => { await alerts.idle(); return alerts.list(deviceId, { limit: 50 }); };
  return { auth, monitor, alerts, events, seen, list, stop, presence: (deviceId: string, online: boolean) => presence(deviceId, online) };
}

test('default limits 16–33 °C / 30–85 %, hold 60 s, recovery margin 0.5 °C: exactly one event per change, re-raised after recovery', async t => {
  clean(t);
  const { monitor, seen, list } = await boot(t);
  assert.deepEqual(monitor.getSettings(), { enabled: true, temperatureHigh: 33, temperatureLow: 16, humidityHigh: 85, humidityLow: 30, holdSeconds: 60 });

  for (let s = 0; s < 60; s += 2) monitor.record('esp-1', 34, 60, T0 + s * S);   // 58 s outside: not yet
  assert.equal((await list()).items.length, 0, 'no alert before the hold time');
  monitor.record('esp-1', 34.5, 60, T0 + 60 * S);                                  // 60 s: raised
  for (let s = 62; s < 90; s += 2) monitor.record('esp-1', 34, 60, T0 + s * S);    // still high: nothing new
  monitor.record('esp-1', 32.6, 60, T0 + 92 * S);                                  // inside, but within the 0.5 °C margin
  let page = await list();
  assert.equal(page.items.length, 1);
  assert.equal(page.active.length, 1);
  const [first] = page.active;
  assert.deepEqual([first.kind, first.value, first.threshold, first.state, first.delivery], ['temperature_high', 34.5, 33, 'open', 'in_app']);
  assert.equal(new Date(first.openedAt).getTime(), T0 + 60 * S, 'opened when the hold time is over');

  monitor.record('esp-1', 32.4, 60, T0 + 94 * S);                                  // recovered
  page = await list();
  assert.equal(page.active.length, 0);
  assert.deepEqual([page.items[0].state, page.items[0].closeReason, page.items[0].closeValue], ['closed', 'recovered', 32.4]);

  for (let s = 100; s <= 160; s += 2) monitor.record('esp-1', 33.5, 60, T0 + s * S); // over again for 60 s: a new alert
  page = await list();
  assert.equal(page.items.length, 2);
  assert.notEqual(page.items[0].id, page.items[1].id);
  assert.deepEqual(seen.map(e => e[0]), ['alert.opened', 'alert.closed', 'alert.opened']);
  assert.deepEqual(seen.map(e => e[1]), [first.id, first.id, page.items[0].id]);
});

test('humidity uses its 2-point margin; turning alerts off closes them as "disabled"', async t => {
  clean(t);
  const { monitor, list } = await boot(t);
  for (let s = 0; s <= 60; s += 2) monitor.record('esp-1', 25, 90, T0 + s * S);
  monitor.record('esp-1', 25, 84, T0 + 62 * S);                                   // < 85 but not below 83: still open
  assert.equal((await list()).active.length, 1);
  monitor.updateSettings({ enabled: false });
  const page = await list();
  assert.equal(page.active.length, 0);
  assert.deepEqual([page.items[0].kind, page.items[0].closeReason], ['humidity_high', 'disabled']);
});

test('offline comes from the gateway: one event per disconnection, closed when the board says hello again', async t => {
  clean(t);
  const { presence, seen, list } = await boot(t);
  presence('esp-1', true);                     // online without an open alert: nothing
  presence('esp-1', false);
  presence('esp-1', false);                    // the same conclusion twice: still one alert
  let page = await list();
  assert.equal(page.items.length, 1);
  assert.deepEqual([page.active[0].kind, page.active[0].message, page.active[0].value], ['offline', OFFLINE_MESSAGE, null]);
  presence('esp-1', true);
  presence('esp-1', true);
  page = await list();
  assert.equal(page.active.length, 0);
  assert.equal(page.items[0].closeReason, 'online');
  assert.deepEqual(seen.map(e => e[0]), ['alert.opened', 'alert.closed']);
  assert.equal((await list('other')).items.length, 0, 'per device');
});

test('alert-settings.json is imported exactly once with the existing validator; later changes are stored with a version', async t => {
  clean(t);
  const dir = mkdtempSync(join(tmpdir(), 'aiot-alerts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'aiot.sqlite');
  writeFileSync(join(dir, 'alert-settings.json'), JSON.stringify({ temperatureHigh: 30, holdSeconds: 10 }));

  const first = await boot(t, file);
  assert.equal(first.monitor.getSettings().temperatureHigh, 30);
  assert.deepEqual([(await first.alerts.settings()).source, (await first.alerts.settings()).version], ['alert-settings.json', 1]);
  await first.stop();

  // The old file changes afterwards (or an old page writes it): the database now wins.
  writeFileSync(join(dir, 'alert-settings.json'), JSON.stringify({ temperatureHigh: 28 }));
  const second = await boot(t, file);
  assert.equal(second.monitor.getSettings().temperatureHigh, 30, 'not imported a second time');
  second.monitor.updateSettings({ humidityHigh: 80 });
  await second.alerts.idle();
  const stored = await second.alerts.settings();
  assert.deepEqual([stored.humidityHigh, stored.temperatureHigh, stored.version, stored.source], [80, 30, 2, 'api']);
  await second.stop();

  const third = await boot(t, file);
  assert.equal(third.monitor.getSettings().humidityHigh, 80, 'kept across restarts');
});

test('an invalid alert-settings.json is not imported (defaults instead)', async t => {
  clean(t);
  const dir = mkdtempSync(join(tmpdir(), 'aiot-alerts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'alert-settings.json'), JSON.stringify({ temperatureLow: 40, temperatureHigh: 30 }));
  const { monitor, alerts } = await boot(t, join(dir, 'aiot.sqlite'));
  assert.equal(monitor.getSettings().temperatureHigh, 33);
  assert.equal((await alerts.settings()).source, 'default');
});

test('after a restart open sensor alerts close as "restart" (the monitor starts over); offline stays open until hello', async t => {
  clean(t);
  const dir = mkdtempSync(join(tmpdir(), 'aiot-alerts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'aiot.sqlite');
  const first = await boot(t, file);
  for (let s = 0; s <= 60; s += 2) first.monitor.record('esp-1', 10, 50, T0 + s * S);
  first.presence('esp-2', false);
  await first.alerts.idle();
  await first.stop();

  const second = await boot(t, file);
  const one = await second.list('esp-1');
  assert.deepEqual([one.active.length, one.items[0].kind, one.items[0].closeReason], [0, 'temperature_low', 'restart']);
  assert.equal((await second.list('esp-2')).active.length, 1);
  second.presence('esp-2', true);
  assert.equal((await second.list('esp-2')).active.length, 0);
});

test('GET /alerts pages the history newest first with a cursor and validates its input', async t => {
  clean(t);
  const { alerts, presence } = await boot(t);
  for (let i = 0; i < 5; i++) { presence('esp-1', false); presence('esp-1', true); await alerts.idle(); }
  const controller = new AlertsController(alerts);
  const first = await controller.list('esp-1', undefined, '2');
  assert.equal(first.items.length, 2);
  assert.ok(first.nextCursor);
  assert.equal(first.settings.temperatureHigh, 33);
  const ids = first.items.map(i => i.id);
  let cursor: string | null = first.nextCursor;
  while (cursor) {
    const page = await controller.list('esp-1', cursor, '2');
    ids.push(...page.items.map(i => i.id));
    cursor = page.nextCursor;
  }
  assert.equal(new Set(ids).size, 5);
  await assert.rejects(controller.list('esp-1', undefined, '0'), (error: any) => error.code === 'VALIDATION');
  assert.throws(() => decodeAlertCursor('rác'), (error: any) => error.code === 'VALIDATION');
});
