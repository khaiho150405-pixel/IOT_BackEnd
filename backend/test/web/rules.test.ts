import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { AuthService } from '../../src/auth/auth.service';
import { AiotGateway } from '../../src/aiot/aiot.gateway';
import type { AiotService } from '../../src/aiot/aiot.service';
import { HistoryStore } from '../../src/aiot/history';
import type { SensorMonitor } from '../../src/aiot/sensor-monitor';
import { AlertsService } from '../../src/web/alerts/alerts.service';
import { NotificationService } from '../../src/web/alerts/notification.service';
import { WebClock } from '../../src/web/clock';
import { DatabaseService } from '../../src/web/db/database.service';
import { WebError } from '../../src/web/errors';
import { LiveEvents } from '../../src/web/live/live-events';
import { MAX_RULES_PER_DEVICE, RulesService } from '../../src/web/rules/rules.service';

process.env.AUTH_DB_FILE = ':memory:';
delete process.env.DATABASE_URL;
delete process.env.OWNER_USERNAME;

/** Local (UTC+7) wall time → instant. */
const at = (local: string) => Date.parse(`${local}+07:00`);
const S = 1000;

interface Board {
  connected: boolean;
  ledEnabled: boolean;
  temperature: number;
  humidity: number;
  /** setLed throws this WebError code. */
  ledFails?: string;
  /** sayText answers this instead of delivering. */
  speech?: 'offline' | 'busy' | 'no_voice';
}

/** RulesService with the real database, clock and alert box, around a fake board the test drives. */
async function harness(t: test.TestContext) {
  const auth = new AuthService();
  await auth.ready();
  t.after(() => auth.onModuleDestroy());
  const db = new DatabaseService(auth);
  const clock = new WebClock();
  clock.set(at('2027-01-04T08:00:00'));
  const board: Board = { connected: true, ledEnabled: false, temperature: 27, humidity: 60 };
  const calls: string[] = [];
  let presence: (deviceId: string, online: boolean) => void = () => {};
  /** Runs inside the next action (e.g. the board dropping while the rule speaks). */
  let duringAction: (() => void) | null = null;
  const control = {
    async setLed(deviceId: string, enabled: boolean) {
      calls.push(`led:${enabled ? 'on' : 'off'}`);
      duringAction?.();
      if (!board.connected) throw new WebError('DEVICE_OFFLINE', 'offline');
      if (board.ledFails) throw new WebError(board.ledFails as never, board.ledFails);
      board.ledEnabled = enabled;
      return { id: deviceId, ledEnabled: enabled };
    },
  };
  const gateway = {
    dashboardDevices: () => [{ id: 'dev', connected: board.connected, ledEnabled: board.ledEnabled,
      sensor: { temperature: board.temperature, humidity: board.humidity, receivedAt: new Date().toISOString(), stale: false } }],
    onPresence(listener: typeof presence) { presence = listener; },
    async sayText(_deviceId: string, text: string) {
      calls.push(`say:${text}`);
      duringAction?.();
      if (!board.connected) return { delivered: false, reason: 'offline' as const };
      return board.speech ? { delivered: false, reason: board.speech } : { delivered: true };
    },
  };
  const live = new LiveEvents();
  const events: string[] = [];
  live.subscribe(event => { events.push(event.type); });
  const alerts = new AlertsService({} as SensorMonitor, {} as AiotGateway, db, new NotificationService(db, live, clock), live, clock);
  const service = new RulesService(db, clock, control as never, gateway as never, alerts, live);
  await service.onApplicationBootstrap();
  t.after(() => service.onModuleDestroy());
  const step = async (seconds = 1) => { clock.advance(seconds * S); await service.tick(); await service.settle(); };
  const runs = async () => (await service.list('dev')).runs.slice().reverse();
  const box = async () => (await alerts.list('dev', { limit: 50 })).items;
  return {
    db, clock, board, calls, events, service, step, runs, box,
    presence: async (online: boolean) => { board.connected = online; presence('dev', online); await service.settle(); },
    during: (fn: (() => void) | null) => { duringAction = fn; },
    /** The gateway's presence event as it arrives (not awaited). */
    emit: (online: boolean) => { board.connected = online; presence('dev', online); },
  };
}

const humid = (threshold = 85, holdSeconds = 60) => ({ type: 'sensor', quantity: 'humidity', operator: '>', threshold, holdSeconds });
const led = (enabled = true) => ({ type: 'led', enabled });

// ------------------------------------------------------------ validation and CRUD

test('validation: only declared kinds and fields; limit per device; version compare-and-set', async t => {
  const h = await harness(t);
  const bad = [
    { condition: { type: 'motion' }, action: led() },
    { condition: humid(), action: { type: 'shell', command: 'rm' } },
    { condition: { ...humid(), extra: 1 }, action: led() },
    { condition: humid(), action: led(), script: 'x' },
    { condition: humid(120), action: led() },
    { condition: { type: 'time', time: '24:00', days: [] }, action: led() },
    { condition: { type: 'time', time: '07:00', days: [1, 1] }, action: led() },
    { condition: { type: 'presence', to: 'away' }, action: led() },
    { condition: humid(), action: { type: 'speak', text: '' } },
    { condition: humid(), action: { type: 'notify', message: 'x'.repeat(201) } },
  ];
  for (const body of bad) {
    await assert.rejects(h.service.create('dev', body), (error: WebError) => error.code === 'VALIDATION' && /^Luật không hợp lệ/.test(error.message),
      JSON.stringify(body));
  }
  const created = await h.service.create('dev', { condition: humid(), action: led() });
  assert.equal(created.summary, 'Nếu độ ẩm > 85 % liên tục 60 giây thì bật đèn');
  assert.equal(created.cooldownSeconds, 300);
  assert.equal(created.maxPerHour, 6);
  const patched = await h.service.update('dev', created.id, { version: 1, action: { type: 'notify', message: 'Ẩm quá' } });
  assert.equal(patched.version, 2);
  await assert.rejects(h.service.update('dev', created.id, { version: 1, enabled: false }), (e: WebError) => e.code === 'VERSION_CONFLICT');
  await assert.rejects(h.service.update('dev', created.id, { version: 2, action: { type: 'led' } }), (e: WebError) => e.code === 'VALIDATION');
  for (let i = 1; i < MAX_RULES_PER_DEVICE; i++) await h.service.create('dev', { condition: { type: 'presence', to: 'offline' }, action: led(false) });
  await assert.rejects(h.service.create('dev', { condition: humid(), action: led() }), (e: WebError) => e.code === 'CONFLICT');
  await h.service.remove('dev', created.id);
  await assert.rejects(h.service.remove('dev', created.id), (e: WebError) => e.code === 'NOT_FOUND');
  assert.equal((await h.service.list('dev')).limits.maxRules, 20);
});

// ------------------------------------------------------------ 3 conditions × 3 actions

test('sensor → LED: runs only when the humidity stays above the threshold for the hold time, once per stretch, ACK confirmed', async t => {
  const h = await harness(t);
  const rule = await h.service.create('dev', { condition: humid(85, 60), action: led(true), cooldownSeconds: 0 });
  h.board.humidity = 90;
  await h.step();
  for (let s = 0; s < 58; s += 2) await h.step(2);
  assert.deepEqual(h.calls, [], 'not before 60 s');
  await h.step(2);
  assert.deepEqual(h.calls, ['led:on']);
  for (let s = 0; s < 10; s++) await h.step();
  assert.deepEqual(h.calls, ['led:on'], 'still true: no new run');
  let runs = await h.runs();
  assert.equal(runs.length, 1);
  assert.equal(runs[0].result, 'ok');
  assert.equal(runs[0].ledConfirmed, true);
  assert.match(runs[0].trigger, /^Độ ẩm 90 % > 85 % liên tục 60 giây$/);
  assert.match(runs[0].id, new RegExp(`^${rule.id}@sensor:`));
  assert.ok(h.events.includes('rule.ran'));
  // Back below, then above again long enough: a second run.
  h.board.humidity = 80; await h.step();
  h.board.humidity = 88; await h.step();
  await h.step(61);
  runs = await h.runs();
  assert.deepEqual(runs.map(r => r.result), ['ok', 'ok']);
  const listed = (await h.service.list('dev')).rules[0];
  assert.equal(listed.lastResult, 'ok');
});

test('sensor → speak and → notify (temperature below a threshold, no hold)', async t => {
  const h = await harness(t);
  await h.service.create('dev', { condition: { type: 'sensor', quantity: 'temperature', operator: '<', threshold: 18, holdSeconds: 0 }, action: { type: 'speak', text: 'Phòng lạnh quá' } });
  await h.service.create('dev', { condition: { type: 'sensor', quantity: 'temperature', operator: '<', threshold: 18, holdSeconds: 0 }, action: { type: 'notify', message: 'Phòng dưới 18 độ' } });
  h.board.temperature = 17.5;
  await h.step();
  assert.deepEqual(h.calls, ['say:Phòng lạnh quá']);
  const runs = await h.runs();
  assert.deepEqual(runs.map(r => r.result), ['ok', 'ok']);
  assert.deepEqual(runs.map(r => r.ledConfirmed), [null, null]);
  const [notice] = await h.box();
  assert.equal(notice.kind, 'rule');
  assert.equal(notice.message, 'Phòng dưới 18 độ');
  assert.equal(notice.delivery, 'in_app');
  assert.ok(h.events.includes('alert.opened'));
});

test('time → LED / speak / notify at the e2e clock time, on the chosen days; a jump far past the time is skipped as missed', async t => {
  const h = await harness(t);
  // 2027-01-04 is a Monday.
  h.clock.set(at('2027-01-04T21:59:58'));
  await h.service.create('dev', { condition: { type: 'time', time: '22:00', days: [] }, action: led(false) });
  await h.service.create('dev', { condition: { type: 'time', time: '22:00', days: [1] }, action: { type: 'speak', text: 'Đi ngủ thôi' } });
  await h.service.create('dev', { condition: { type: 'time', time: '22:00', days: [2] }, action: { type: 'notify', message: 'Thứ ba' } });
  await h.step();
  assert.deepEqual(h.calls, []);
  await h.step(2);
  assert.deepEqual(h.calls.sort(), ['led:off', 'say:Đi ngủ thôi']);
  await h.step(5);
  assert.equal((await h.runs()).length, 2, 'once per due time');
  // Tuesday 22:00: the daily LED rule and the Tuesday notice; the jump over Monday→Tuesday is under a minute late here.
  h.clock.set(at('2027-01-05T22:00:10'));
  await h.step(0);
  let runs = await h.runs();
  assert.equal(runs.length, 4);
  assert.equal((await h.box())[0].message, 'Thứ ba');
  // Wednesday: the clock jumps to 22:05, five minutes late: recorded as skipped (missed), not run.
  h.clock.set(at('2027-01-06T21:00:00')); await h.step(0);
  h.clock.set(at('2027-01-06T22:05:00')); await h.step(0);
  runs = await h.runs();
  assert.equal(runs.length, 5);
  assert.equal(runs[4].result, 'skipped');
  assert.match(runs[4].detail!, /Bỏ lỡ/);
  assert.equal(h.calls.filter(c => c === 'led:off').length, 2);
});

test('presence → notify / LED / speak: offline notifies; LED and speech to an offline board fail; reconnect speaks', async t => {
  const h = await harness(t);
  await h.service.create('dev', { condition: { type: 'presence', to: 'offline' }, action: { type: 'notify', message: 'ESP32 mất kết nối' } });
  await h.service.create('dev', { condition: { type: 'presence', to: 'offline' }, action: led(true) });
  await h.service.create('dev', { condition: { type: 'presence', to: 'offline' }, action: { type: 'speak', text: 'Alo' } });
  await h.service.create('dev', { condition: { type: 'presence', to: 'online' }, action: { type: 'speak', text: 'Đã kết nối lại' } });
  await h.presence(false);
  let runs = await h.runs();
  assert.deepEqual(runs.map(r => r.result).sort(), ['failed', 'failed', 'ok']);
  const ledRun = runs.find(r => r.ledConfirmed !== null)!;
  assert.equal(ledRun.ledConfirmed, false);
  assert.match(ledRun.detail!, /offline/);
  assert.match(runs.find(r => r.detail?.includes('nói'))!.detail!, /offline/);
  assert.equal((await h.box())[0].message, 'ESP32 mất kết nối');
  await h.presence(true);
  runs = await h.runs();
  assert.equal(runs.length, 4);
  assert.equal(runs[3].result, 'ok');
  assert.equal(h.calls.at(-1), 'say:Đã kết nối lại');
});

// ------------------------------------------------------------ outcomes and guards

test('LED without ACK is "unconfirmed" (ledConfirmed false, not re-sent); a busy board fails; speech without voice fails', async t => {
  const h = await harness(t);
  await h.service.create('dev', { condition: humid(85, 0), action: led(true) });
  h.board.ledFails = 'ACK_TIMEOUT';
  h.board.humidity = 90;
  await h.step();
  await h.step(); await h.step();
  let runs = await h.runs();
  assert.equal(runs.length, 1);
  assert.equal(runs[0].result, 'unconfirmed');
  assert.equal(runs[0].ledConfirmed, false);
  assert.deepEqual(h.calls, ['led:on'], 'never re-sent');

  const busy = await harness(t);
  await busy.service.create('dev', { condition: humid(85, 0), action: led(true) });
  await busy.service.create('dev', { condition: humid(85, 0), action: { type: 'speak', text: 'Ẩm' } });
  busy.board.ledFails = 'DEVICE_BUSY'; busy.board.speech = 'no_voice'; busy.board.humidity = 95;
  await busy.step();
  runs = await busy.runs();
  assert.deepEqual(runs.map(r => r.result), ['failed', 'failed']);
  assert.match(runs.map(r => r.detail).join(' | '), /bận.*\|.*giọng nói|giọng nói.*\|.*bận/);
});

test('cooldown: a new trigger within the cooldown is skipped with the reason; after it the rule runs again', async t => {
  const h = await harness(t);
  await h.service.create('dev', { condition: { type: 'presence', to: 'offline' }, action: { type: 'notify', message: 'Mất kết nối' }, cooldownSeconds: 120 });
  await h.presence(false); await h.presence(true);
  h.clock.advance(30 * S);
  await h.presence(false); await h.presence(true);
  h.clock.advance(100 * S);
  await h.presence(false);
  const runs = await h.runs();
  assert.deepEqual(runs.map(r => r.result), ['ok', 'skipped', 'ok']);
  assert.match(runs[1].detail!, /thời gian chờ 120 giây/);
  // A notice cannot drop the board: a reconnect right after it is not an "own event", only the cooldown applies.
  const quick = await harness(t);
  await quick.service.create('dev', { condition: { type: 'presence', to: 'online' }, action: { type: 'notify', message: 'Online' }, cooldownSeconds: 600 });
  await quick.presence(true); await quick.presence(false); await quick.presence(true);
  const again = await quick.runs();
  assert.deepEqual(again.map(r => r.result), ['ok', 'skipped']);
  assert.match(again[1].detail!, /thời gian chờ 600 giây/);
  assert.equal((await h.box()).length, 2, 'skipped trigger sends nothing');
});

test('hourly limit: more runs than maxPerHour in a rolling hour are skipped', async t => {
  const h = await harness(t);
  await h.service.create('dev', { condition: { type: 'presence', to: 'online' }, action: { type: 'notify', message: 'Online' }, cooldownSeconds: 0, maxPerHour: 2 });
  for (let i = 0; i < 3; i++) { await h.presence(true); h.clock.advance(60 * S); }
  h.clock.advance(3600 * S);
  await h.presence(true);
  const runs = await h.runs();
  assert.deepEqual(runs.map(r => r.result), ['ok', 'ok', 'skipped', 'ok']);
  assert.match(runs[2].detail!, /2 lần trong một giờ/);
});

test('no self-loop: an event caused by the rule\'s own action does not run it again', async t => {
  const h = await harness(t);
  // Speaking on reconnect makes the board drop and come back (as a failed delivery would).
  await h.service.create('dev', { condition: { type: 'presence', to: 'online' }, action: { type: 'speak', text: 'Xin chào' }, cooldownSeconds: 0 });
  let bounced = false;
  h.during(() => { if (bounced) return; bounced = true; h.emit(false); h.emit(true); });
  await h.presence(true);
  await h.service.settle();
  h.during(null);
  const runs = await h.runs();
  assert.deepEqual(h.calls, ['say:Xin chào'], 'spoken once');
  assert.deepEqual(runs.map(r => r.result), ['ok', 'skipped']);
  assert.match(runs[1].detail!, /chính hành động của luật này/);
  // After the guard window, a real reconnect runs it again.
  h.clock.advance(11 * S);
  await h.presence(false); await h.presence(true);
  assert.deepEqual(h.calls, ['say:Xin chào', 'say:Xin chào']);
});

test('one trigger runs once even with two runners on the same database; disabled rules do not run', async t => {
  const h = await harness(t);
  const rule = await h.service.create('dev', { condition: humid(85, 0), action: { type: 'notify', message: 'Ẩm' } });
  const other = new RulesService(h.db, h.clock, {} as never, { dashboardDevices: () => [], onPresence() {}, sayText: async () => ({ delivered: true }) } as never, { notice: async () => { throw new Error('must not run'); } } as never, { publish() {} } as never);
  h.board.humidity = 90;
  // Same trigger key (same "since" second) inserted twice: the second insert loses.
  h.clock.set(at('2027-01-04T09:00:00'));
  await h.service.tick();
  const [run] = (await h.service.list('dev')).runs;
  await assert.doesNotReject((other as any).trigger((await (await h.db.dataSource()).getRepository('WebRule').findOneByOrFail({ id: rule.id })), { key: run.id.split('@')[1], text: 'x', at: h.clock.now() }));
  await h.service.settle();
  assert.equal((await h.runs()).length, 1);
  assert.equal((await h.box()).length, 1);
  const latest = (await h.service.list('dev')).rules[0];
  await h.service.update('dev', rule.id, { version: latest.version, enabled: false });
  h.board.humidity = 70; await h.step(); h.board.humidity = 95; await h.step();
  assert.equal((await h.runs()).length, 1);
});

// ------------------------------------------------------------ gateway.sayText (added for LU)

test('gateway.sayText: speaks on an online idle board; busy and offline are refused without waiting', async t => {
  process.env.DEVICE_TOKEN = 'rules-say-text-token-with-at-least-24-characters';
  const ai = { async speak() { await sleep(50); return Buffer.alloc(640); } };
  const http = createServer(), gateway = new AiotGateway(ai as unknown as AiotService, new HistoryStore());
  gateway.attach(http); http.listen(0, '127.0.0.1'); await once(http, 'listening');
  t.after(async () => { gateway.onModuleDestroy(); await new Promise<void>(resolve => http.close(() => resolve())); });
  const ws = new WebSocket(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/aiot`, { headers: { Authorization: `Bearer ${process.env.DEVICE_TOKEN}` } });
  const messages: any[] = [];
  ws.on('message', (data, binary) => {
    if (binary) return;
    const message = JSON.parse(data.toString()); messages.push(message);
    if (message.type === 'audio_end') ws.send(JSON.stringify({ type: 'playback_done', id: message.id }));
  });
  await once(ws, 'open');
  ws.send(JSON.stringify({ type: 'hello', device_id: 'say-device', audio: { format: 'pcm_s16le', sample_rate: 16000, channels: 1 } }));
  for (let i = 0; i < 300 && !messages.some(m => m.state === 'listening'); i++) await sleep(10);

  assert.deepEqual(await gateway.sayText('nobody', 'Xin chào'), { delivered: false, reason: 'offline' });
  const first = gateway.sayText('say-device', 'Xin chào');
  assert.deepEqual(await gateway.sayText('say-device', 'Chen ngang'), { delivered: false, reason: 'busy' });
  assert.deepEqual(await first, { delivered: true });
  assert.ok(messages.some(m => m.type === 'display'), 'the sentence is shown on the OLED');
  assert.ok(messages.some(m => m.type === 'audio_end'));
  assert.equal(gateway.dashboardDevices().find(d => d.id === 'say-device')?.busy, false, 'idle again');
  ws.close();
});
