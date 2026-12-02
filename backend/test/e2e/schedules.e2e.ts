import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

// HG on the real NestJS app, no browser at all: schedules run with every tab closed, once per
// firing across a restart, offline boards are recorded as failures; timers are set and cancelled.
const SERVER = pathToFileURL(resolve(__dirname, '..', '..', 'scripts', 'e2e-server.mjs')).href;
const at = (local: string) => Date.parse(`${local}+07:00`);

async function until(check: () => boolean | Promise<boolean>, timeout = 10_000) {
  const start = Date.now();
  while (!await check()) { if (Date.now() - start > timeout) throw new Error('Timed out'); await sleep(100); }
}

test('e2e HG: schedule with tabs closed, restart before the time, offline board, timers', { timeout: 240_000 }, async t => {
  const { startE2eServer } = await import(SERVER);
  const server = await startE2eServer({});
  t.after(() => server.stop());
  const { baseUrl, sim } = server;
  const device = encodeURIComponent(sim.deviceId);
  let token = (await server.login()).accessToken;
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${baseUrl}/api/devices/${device}/${path}`, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(method === 'GET' ? {} : { 'Idempotency-Key': randomUUID() }) },
    });
    return { status: response.status, body: await response.json() as any };
  };
  const clock = (body: unknown) => fetch(`${baseUrl}/__test/clock`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const ledNow = async () => (await (await fetch(`${baseUrl}/api/devices`, { headers: { Authorization: `Bearer ${token}` } })).json()).devices
    .find((d: any) => d.id === sim.deviceId)?.ledEnabled;
  await until(async () => (await ledNow()) !== undefined);
  await call('POST', 'led', { enabled: false });

  // 1. Created through the API, nobody watching: it runs at 07:00 by the e2e clock, once.
  await clock({ at: at('2027-01-04T06:59:30') });
  const created = await call('POST', 'schedules', { time: '07:00', days: [1], action: 'led_on' });
  assert.equal(created.status, 201);
  assert.equal(created.body.nextRunAt, new Date(at('2027-01-04T07:00:00')).toISOString());
  await clock({ at: at('2027-01-04T07:00:02') });
  const ran = async (id: string) => (await call('GET', 'schedules')).body.schedules.find((s: any) => s.id === id);
  await until(async () => (await ran(created.body.id))?.lastResult === 'ok');
  assert.equal(sim.ledEnabled, true);
  await sleep(2500); // a few more ticks
  let list = (await call('GET', 'schedules')).body;
  assert.equal(list.runs.filter((r: any) => r.scheduleId === created.body.id).length, 1, 'one run for one firing');
  assert.equal(list.schedules[0].nextRunAt, new Date(at('2027-01-11T07:00:00')).toISOString());

  // 2. Restart before the time (the clock resets to real time on restart, the schedule stays).
  const off = await call('POST', 'schedules', { time: '22:00', days: [], date: '2027-01-04', action: 'led_off' });
  assert.equal(off.status, 201);
  await server.restart({});
  token = (await server.login()).accessToken;
  await until(async () => sim.connected === true && (await ledNow()) !== undefined);
  await clock({ at: at('2027-01-04T22:00:02') });
  await until(async () => (await ran(off.body.id))?.lastResult === 'ok');
  assert.equal(sim.ledEnabled, false);
  await sleep(2500);
  list = (await call('GET', 'schedules')).body;
  assert.equal(list.runs.filter((r: any) => r.scheduleId === off.body.id).length, 1);
  const done = list.schedules.find((s: any) => s.id === off.body.id);
  assert.equal(done.enabled, false, 'a one-time schedule is spent');

  // 3. Board offline when due: failed, and nothing is sent when it comes back.
  const third = await call('POST', 'schedules', { time: '23:00', days: [], date: '2027-01-04', action: 'led_on' });
  await sim.close();
  await until(async () => (await ledNow()) === undefined || (await (await fetch(`${baseUrl}/api/devices`, { headers: { Authorization: `Bearer ${token}` } })).json()).devices.find((d: any) => d.id === sim.deviceId)?.connected === false);
  await clock({ at: at('2027-01-04T23:00:02') });
  await until(async () => (await ran(third.body.id))?.lastResult === 'failed');
  assert.match((await ran(third.body.id)).lastDetail, /offline/);
  await sim.start();
  await until(async () => (await ledNow()) !== undefined);
  await sleep(2500);
  assert.equal(sim.ledEnabled, false, 'not replayed when the board is back');

  // Stale version: 409.
  const patched = await call('PATCH', `schedules/${created.body.id}`, { version: created.body.version, enabled: false });
  assert.equal(patched.status, 200);
  const stale = await call('PATCH', `schedules/${created.body.id}`, { version: created.body.version, enabled: true });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'VERSION_CONFLICT');
  assert.equal((await call('DELETE', `schedules/${created.body.id}`)).status, 200);

  // 4. Countdown timers: set, list, cancel; a cancelled one is gone.
  const timer = await call('POST', 'timers', { seconds: 600, label: 'tắt bếp' });
  assert.equal(timer.status, 201);
  assert.equal((await call('GET', 'timers')).body.timers.filter((x: any) => x.id === timer.body.id).length, 1);
  assert.equal((await call('DELETE', `timers/${timer.body.id}`)).status, 200);
  assert.equal((await call('DELETE', `timers/${timer.body.id}`)).status, 404);
  assert.equal((await call('GET', 'timers')).body.timers.length, 0);
  assert.equal((await call('POST', 'timers', { seconds: 0 })).status, 400);
});
