import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { AuthService } from '../../src/auth/auth.service';
import { WebClock } from '../../src/web/clock';
import { DatabaseService } from '../../src/web/db/database.service';
import { WebError } from '../../src/web/errors';
import { localDate, nextDateFor, nextRun, specProblem } from '../../src/web/schedules/next-run';
import { ScheduleService } from '../../src/web/schedules/schedules.service';

process.env.AUTH_DB_FILE = ':memory:';
delete process.env.DATABASE_URL;
delete process.env.OWNER_USERNAME;

/** Local (UTC+7) wall time → instant. */
const at = (local: string) => Date.parse(`${local}+07:00`);
const isoAt = (local: string) => new Date(at(local)).toISOString();

// ------------------------------------------------------------ next run

test('next run: repeats on the chosen weekdays, later today or a week on', () => {
  // 2027-01-04 is a Monday.
  const mondayWednesday = { time: '07:30', days: [1, 3], date: null };
  assert.equal(nextRun(mondayWednesday, at('2027-01-04T06:00:00')), at('2027-01-04T07:30:00'));
  assert.equal(nextRun(mondayWednesday, at('2027-01-04T07:30:00')), at('2027-01-06T07:30:00'), 'strictly after: not the same slot again');
  assert.equal(nextRun({ time: '07:30', days: [1], date: null }, at('2027-01-04T08:00:00')), at('2027-01-11T07:30:00'));
});

test('next run: across midnight and the weekend, in Asia/Ho_Chi_Minh not UTC', () => {
  // Saturday 23:59 local is still Saturday 16:59 UTC: Sunday 00:00 local comes one minute later.
  assert.equal(nextRun({ time: '00:00', days: [0], date: null }, at('2027-01-09T23:59:00')), at('2027-01-10T00:00:00'));
  // Weekend only, asked on a Friday evening.
  assert.equal(nextRun({ time: '09:00', days: [0, 6], date: null }, at('2027-01-08T20:00:00')), at('2027-01-09T09:00:00'));
  // 06:00 local is 23:00 UTC of the day before: still the local Monday.
  assert.equal(nextRun({ time: '06:00', days: [1], date: null }, at('2027-01-03T12:00:00')), at('2027-01-04T06:00:00'));
});

test('next run: once on a date, null when past; the default date is the next time it is still ahead', () => {
  assert.equal(nextRun({ time: '22:00', days: [], date: '2027-01-04' }, at('2027-01-04T21:00:00')), at('2027-01-04T22:00:00'));
  assert.equal(nextRun({ time: '22:00', days: [], date: '2027-01-04' }, at('2027-01-04T22:00:00')), null);
  assert.equal(nextDateFor('22:00', at('2027-01-04T21:00:00')), '2027-01-04');
  assert.equal(nextDateFor('06:00', at('2027-01-04T21:00:00')), '2027-01-05');
  assert.equal(localDate(at('2027-01-01T00:30:00')), '2027-01-01', 'local date, not the UTC one (still 2026-12-31)');
  assert.equal(specProblem({ time: '24:00', days: [] }), 'Giờ phải có dạng HH:MM (00:00 đến 23:59).');
  assert.ok(specProblem({ time: '07:00', days: [7] }));
  assert.ok(specProblem({ time: '07:00', days: [1, 1] }));
  assert.ok(specProblem({ time: '07:00', days: [], date: '2027-02-30' }));
  assert.equal(specProblem({ time: '07:00', days: [1, 5], date: null }), null);
});

// ------------------------------------------------------------ runner

interface Harness {
  service: ScheduleService;
  clock: WebClock;
  leds: Array<{ deviceId: string; enabled: boolean; requestId?: string }>;
  board: { connected: boolean; ledEnabled?: boolean; fail?: string; hold?: Promise<void> };
  events: string[];
}

async function database() {
  const auth = new AuthService();
  await auth.ready();
  return { auth, db: new DatabaseService(auth) };
}

function harness(db: DatabaseService, clock = new WebClock(), board: Harness['board'] = { connected: true, ledEnabled: false }): Harness {
  const leds: Harness['leds'] = [];
  const events: string[] = [];
  const control = {
    async setLed(deviceId: string, enabled: boolean, context: { requestId?: string }) {
      leds.push({ deviceId, enabled, requestId: context.requestId });
      await board.hold;
      if (!board.connected) throw new WebError('DEVICE_OFFLINE', 'ESP32 đang ngoại tuyến.');
      if (board.fail) throw new WebError(board.fail as never, board.fail);
      board.ledEnabled = enabled;
      return { id: deviceId, ledEnabled: enabled };
    },
  };
  const gateway = { dashboardDevices: () => [{ id: 'dev', connected: board.connected, ledEnabled: board.ledEnabled }] };
  const live = { publish: (event: { type: string }) => { events.push(event.type); return event as never; } };
  return { service: new ScheduleService(db, clock, control as never, gateway as never, live as never), clock, leds, board, events };
}

async function runs(db: DatabaseService) {
  return (await (await db.dataSource()).query('SELECT "id", "result", "detail" FROM "web_schedule_runs" ORDER BY "dueAt"')) as Array<{ id: string; result: string; detail: string }>;
}

test('runner: a due schedule runs once with ACK; a second tick or a second runner on the same DB does not run it again', async t => {
  const { auth, db } = await database();
  t.after(() => auth.onModuleDestroy());
  const h = harness(db);
  h.clock.set(at('2027-01-04T06:59:00'));
  const created = await h.service.create('dev', { time: '07:00', days: [1, 2, 3, 4, 5], action: 'led_on' });
  assert.equal(created.nextRunAt, isoAt('2027-01-04T07:00:00'));
  assert.equal(created.timezone, 'Asia/Ho_Chi_Minh');

  await h.service.tick();
  assert.equal(h.leds.length, 0, 'not due yet');
  h.clock.set(at('2027-01-04T07:00:01'));
  // Two runners (two ticks of two instances) see the same due firing at once.
  const other = harness(db, h.clock, h.board);
  await Promise.all([h.service.tick(), other.service.tick(), h.service.tick()]);
  await h.service.settle(); await other.service.settle();
  assert.equal(h.leds.length + other.leds.length, 1, 'exactly one LED command for one firing');
  const [run] = await runs(db);
  assert.equal(run.id, `${created.id}@${isoAt('2027-01-04T07:00:00')}`);
  assert.equal(run.result, 'ok');
  const listed = (await h.service.list('dev')).schedules[0];
  assert.equal(listed.lastResult, 'ok');
  assert.equal(listed.nextRunAt, isoAt('2027-01-05T07:00:00'), 'next weekday');
  assert.ok(h.events.includes('schedule.ran') && h.events.includes('schedule.changed'));
});

test('runner: restart before the time runs once; firings due while down are "missed", never caught up', async t => {
  const { auth, db } = await database();
  t.after(() => auth.onModuleDestroy());
  const first = harness(db);
  first.clock.set(at('2027-01-04T21:00:00'));
  const once = await first.service.create('dev', { time: '22:00', days: [], action: 'led_on' });
  assert.equal(once.date, '2027-01-04');
  const daily = await first.service.create('dev', { time: '21:30', days: [0, 1, 2, 3, 4, 5, 6], action: 'led_off' });

  // "Restart" before 21:30: a new service on the same DB.
  const second = harness(db, first.clock, first.board);
  await second.service.recover();
  assert.equal((await runs(db)).length, 0, 'nothing due at restart');
  second.clock.set(at('2027-01-04T21:30:05'));
  await second.service.tick(); await second.service.settle();
  assert.deepEqual(second.leds.map(l => l.enabled), [false]);

  // Down from 21:40 to 22:10: the one-time 22:00 is missed and disabled, the LED is not touched.
  const third = harness(db, first.clock, first.board);
  third.clock.set(at('2027-01-04T22:10:00'));
  await third.service.recover();
  await third.service.settle();
  assert.equal(third.leds.length, 0);
  const all = await runs(db);
  assert.deepEqual(all.map(r => r.result), ['ok', 'missed']);
  assert.match(all[1].detail, /Bỏ lỡ/);
  const view = (await third.service.list('dev')).schedules.find(s => s.id === once.id)!;
  assert.equal(view.enabled, false);
  assert.equal(view.nextRunAt, null);
  assert.equal(view.lastResult, 'missed');

  // A daily schedule down for two days is missed once and goes on from now, not from the old slot.
  const fourth = harness(db, first.clock, first.board);
  fourth.clock.set(at('2027-01-06T22:00:00'));
  await fourth.service.recover();
  const afterGap = (await fourth.service.list('dev')).schedules.find(s => s.id === daily.id)!;
  assert.equal(afterGap.nextRunAt, isoAt('2027-01-07T21:30:00'));
  assert.equal((await runs(db)).filter(r => r.result === 'missed').length, 2);
});

test('runner: offline board fails and is not replayed; no ACK or a stop mid-command is "unconfirmed" and reconciled', async t => {
  const { auth, db } = await database();
  t.after(() => auth.onModuleDestroy());
  const h = harness(db, new WebClock(), { connected: false });
  h.clock.set(at('2027-01-04T06:59:00'));
  await h.service.create('dev', { time: '07:00', days: [1], action: 'led_on' });
  h.clock.set(at('2027-01-04T07:00:01'));
  await h.service.tick(); await h.service.settle();
  let all = await runs(db);
  assert.equal(all[0].result, 'failed');
  assert.match(all[0].detail, /offline/);
  h.board.connected = true;
  for (let i = 0; i < 3; i++) { h.clock.advance(1000); await h.service.tick(); }
  await h.service.settle();
  assert.equal(h.leds.length, 1, 'never replayed when the board comes back');

  // No ACK in time: unconfirmed, then compared with the LED state the board reports.
  await h.service.create('dev', { time: '07:05', days: [], action: 'led_off' });
  h.board.ledEnabled = true;
  h.board.fail = 'ACK_TIMEOUT';
  h.clock.set(at('2027-01-04T07:05:01'));
  await h.service.tick(); await h.service.settle();
  all = await runs(db);
  assert.equal(all[1].result, 'unconfirmed');
  h.board.fail = undefined;
  await h.service.tick();
  await new Promise(resolve => setTimeout(resolve, 50));
  all = await runs(db);
  assert.match(all[1].detail, /đèn đang bật, không khớp/);
  assert.equal(h.leds.length, 2, 'reconciling never re-sends');

  // The process stops between sending and the ACK: the run stays "running" in the DB.
  let release!: () => void;
  h.board.hold = new Promise<void>(resolve => { release = resolve; });
  await h.service.create('dev', { time: '07:10', days: [], action: 'led_on' });
  h.clock.set(at('2027-01-04T07:10:01'));
  await h.service.tick();
  assert.equal((await runs(db))[2].result, 'running');
  const restarted = harness(db, h.clock, { connected: true, ledEnabled: true });
  await restarted.service.recover();
  assert.equal((await runs(db))[2].result, 'unconfirmed');
  assert.equal(restarted.leds.length, 0, 'not re-sent after the restart');
  await restarted.service.tick();
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.match((await runs(db))[2].detail, /đèn đang bật, khớp/);
  release();
  await h.service.settle();
});

test('schedules: validation, a stale version gets 409 VERSION_CONFLICT, delete removes runs', async t => {
  const { auth, db } = await database();
  t.after(() => auth.onModuleDestroy());
  const h = harness(db);
  h.clock.set(at('2027-01-04T12:00:00'));
  await assert.rejects(h.service.create('dev', { time: '7:00', days: [1], action: 'led_on' }), (e: WebError) => e.code === 'VALIDATION');
  await assert.rejects(h.service.create('dev', { time: '07:00', days: [1], action: 'blink' }), (e: WebError) => e.code === 'VALIDATION');
  await assert.rejects(h.service.create('dev', { time: '07:00', days: [], date: '2027-01-04', action: 'led_on' }), /đã qua/);
  const row = await h.service.create('dev', { time: '07:00', days: [1], action: 'led_on' });
  const saved = await h.service.update('dev', row.id, { version: 1, time: '08:15', days: [2] });
  assert.equal(saved.version, 2);
  assert.equal(saved.nextRunAt, isoAt('2027-01-05T08:15:00'));
  await assert.rejects(h.service.update('dev', row.id, { version: 1, enabled: false }), (e: WebError) => e.code === 'VERSION_CONFLICT' && e.getStatus() === 409);
  const off = await h.service.update('dev', row.id, { version: 2, enabled: false });
  assert.equal(off.nextRunAt, null);
  await assert.rejects(h.service.update('other', row.id, { version: 3 }), (e: WebError) => e.code === 'NOT_FOUND');
  await h.service.remove('dev', row.id);
  assert.deepEqual((await h.service.list('dev')).schedules, []);
});
