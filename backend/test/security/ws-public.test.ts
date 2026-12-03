import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { LiveEvents } from '../../src/web/live/live-events';
import { PUBLIC_ALERT_KEYS, PUBLIC_DEVICE_KEYS, PUBLIC_SENSOR_KEYS } from '../../src/web/security/security';
import { Esp32Sim } from '../support/esp32-sim';
import { personas, request, startApp, OWNER, ACCOUNT, TEST_DEVICE_TOKEN } from './app';

async function until(check: () => boolean, timeout = 7000) {
  const start = Date.now();
  while (!check()) { if (Date.now() - start > timeout) throw new Error('Timed out'); await sleep(10); }
}

function live(port: number, origin?: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/live`, { headers: origin ? { Origin: origin } : {} });
  const messages: any[] = [];
  const state: { closed?: number; refused?: number } = {};
  ws.on('message', data => messages.push(JSON.parse(data.toString())));
  ws.on('close', code => { state.closed = code; });
  ws.on('unexpected-response', (_req, res) => { state.refused = res.statusCode; ws.terminate(); });
  ws.on('error', () => undefined);
  const opened = new Promise<boolean>(done => { ws.once('open', () => done(true)); ws.once('close', () => done(false)); });
  return { ws, messages, state, opened };
}

function checkPublicKeys(devices: any[]) {
  for (const device of devices) {
    assert.deepEqual(Object.keys(device).filter(k => !(PUBLIC_DEVICE_KEYS as readonly string[]).includes(k)), [], 'device keys');
    if (device.sensor) assert.deepEqual(Object.keys(device.sensor).filter(k => !(PUBLIC_SENSOR_KEYS as readonly string[]).includes(k)), []);
    for (const alert of device.alerts ?? []) assert.deepEqual(Object.keys(alert).filter(k => !(PUBLIC_ALERT_KEYS as readonly string[]).includes(k)), []);
  }
}

test('WebSocket matrix: Origin, guest view, bad/revoked tokens, accounts, owner events; /aiot keeps its device token', async t => {
  const { app, port, url, origin } = await startApp(t);
  const { owner, account } = await personas(app);
  const sim = new Esp32Sim({ url: `ws://127.0.0.1:${port}/aiot`, token: TEST_DEVICE_TOKEN, deviceId: 'SIM:BM', sensorIntervalMs: 200 });
  t.after(() => sim.close());
  await sim.start();

  // Foreign Origin: refused at the upgrade with 403. Own origin and non-browser clients (no Origin) pass.
  const foreign = live(port, 'https://evil.example');
  assert.equal(await foreign.opened, false);
  assert.equal(foreign.state.refused, 403);
  const tunnelHost = new WebSocket(`ws://127.0.0.1:${port}/api/live`, { headers: { Origin: 'https://phong.example.org', Host: 'phong.example.org', 'X-Forwarded-Proto': 'https' } });
  tunnelHost.on('error', () => undefined);
  assert.equal(await new Promise(done => { tunnelHost.once('open', () => done(true)); tunnelHost.once('unexpected-response', () => done(false)); }), true, 'tunnel origin');
  tunnelHost.close();

  // Visitor: public view with allowed keys only, no owner events.
  const guest = live(port, origin);
  await guest.opened;
  guest.ws.send(JSON.stringify({ type: 'guest' }));
  await until(() => guest.messages.some(m => m.type === 'devices' && m.devices.some((d: any) => d.connected && d.sensor)));
  const guestView = guest.messages.filter(m => m.type === 'devices').at(-1).devices;
  checkPublicKeys(guestView);
  assert.equal(JSON.stringify(guestView).includes('SIM:BM'), false, 'no MAC for visitors');
  for (const forbidden of ['rssi', 'uptime', 'resetReason', 'transcript', 'busy', 'roomId']) assert.equal(JSON.stringify(guestView).includes(forbidden), false, forbidden);

  // Garbage token and a token of a sign-in that logged out: auth_failed, closed 4401.
  for (const token of ['nope', await (async () => {
    const web = await request(`${url}/api/auth/web/login`, { method: 'POST', origin, body: ACCOUNT });
    const cookie = /__Secure-aiot_rt=[^;]+/.exec(web.headers.get('set-cookie')!)![0];
    await request(`${url}/api/auth/web/logout`, { method: 'POST', origin, cookie });
    return web.body.accessToken as string;
  })()]) {
    const bad = live(port, origin);
    await bad.opened;
    bad.ws.send(JSON.stringify({ type: 'auth', token }));
    await until(() => bad.state.closed !== undefined);
    assert.ok(bad.messages.some(m => m.type === 'auth_failed'));
    assert.equal(bad.state.closed, 4401);
  }

  // Silent connection: closed after 5 s.
  const silent = live(port, origin);
  await silent.opened;

  // Account and owner: full view and owner events; the guest still sees none.
  const signedIn: ReturnType<typeof live>[] = [];
  for (const token of [account.accessToken, owner.accessToken]) {
    const client = live(port, origin);
    await client.opened;
    client.ws.send(JSON.stringify({ type: 'auth', token }));
    await until(() => client.messages.some(m => m.type === 'devices' && m.devices.some((d: any) => d.id === 'SIM:BM')));
    assert.equal(client.messages.find(m => m.type === 'ready').user.username !== undefined, true);
    signedIn.push(client);
  }
  const event = app.get(LiveEvents).publish({ type: 'alert.opened', deviceId: 'SIM:BM' });
  await until(() => signedIn.every(c => c.messages.some(m => m.type === 'event' && m.event.eventId === event.eventId)));
  await sleep(100);
  assert.equal(guest.messages.some(m => m.type === 'event'), false, 'visitors never get owner events');

  await until(() => silent.state.closed !== undefined, 7000);
  assert.equal(silent.state.closed, 4401, 'no hello within 5 s');

  // ESP32 channel: token required, no Origin rule.
  const noToken = new WebSocket(`ws://127.0.0.1:${port}/aiot`);
  const status = await new Promise<number>(done => { noToken.on('unexpected-response', (_r, res) => done(res.statusCode!)); noToken.on('error', () => undefined); });
  assert.equal(status, 401);
  assert.equal(sim.connected, true);
  for (const c of [guest, ...signedIn]) c.ws.close();
});

test('check:public for responses: visitors (also through the tunnel) get no key, device token, transcript or LAN address', async t => {
  const { app, port, url, origin } = await startApp(t);
  const { owner } = await personas(app);
  const sim = new Esp32Sim({ url: `ws://127.0.0.1:${port}/aiot`, token: TEST_DEVICE_TOKEN, deviceId: 'SIM:LEAK', sensorIntervalMs: 200 });
  t.after(() => sim.close());
  await sim.start();
  // A conversation with a recognisable transcript (Ollama is down: the rule fallback answers "bật đèn").
  const marker = 'bật đèn bimat-chuoi-7731';
  const chat = await request(`${url}/api/devices/${encodeURIComponent(sim.deviceId)}/text`, { method: 'POST', token: owner.accessToken, body: { text: marker } });
  assert.equal(chat.status, 201);

  const { scanText } = await import(pathToFileURL(resolve(__dirname, '..', '..', '..', 'scripts', 'check-public.mjs')).href);
  const secrets = [TEST_DEVICE_TOKEN, marker, 'bimat-chuoi-7731', OWNER.password, owner.accessToken, owner.refreshToken, sim.deviceId];
  const tunnel = { 'X-Forwarded-For': '203.0.113.20', 'X-Forwarded-Proto': 'https', Host: 'phong.example.org' };
  const findings: string[] = [];
  for (const path of ['/api/public/devices', '/api/network', '/api/auth/status', '/health', '/manifest.webmanifest', '/sw.js', '/dashboard', '/mobile', '/trust']) {
    const response = await request(`${url}${path}`, { headers: tunnel });
    // /dashboard and /mobile only redirect to /app/ by default (WEB_APP_ROOT=app); the app build is scanned by check:public.
    assert.equal(response.status, ['/dashboard', '/mobile'].includes(path) ? 302 : 200, path);
    for (const f of scanText(response.text, secrets)) findings.push(`${path}: ${f.rule}: ${f.match}`);
  }
  const guest = live(port, origin);
  await guest.opened;
  guest.ws.send(JSON.stringify({ type: 'guest' }));
  await until(() => guest.messages.some(m => m.type === 'devices' && m.devices.length));
  for (const f of scanText(JSON.stringify(guest.messages), secrets)) findings.push(`live guest: ${f.rule}: ${f.match}`);
  guest.ws.close();
  assert.deepEqual(findings, []);
  checkPublicKeys((await request(`${url}/api/public/devices`)).body.devices);
  assert.deepEqual((await request(`${url}/api/network`, { headers: tunnel })).body.ips, [], 'no LAN addresses through the tunnel');
});
