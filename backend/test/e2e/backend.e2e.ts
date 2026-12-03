import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';

// Backend e2e on the real NestJS app through scripts/e2e-server.mjs (random ports, stubs, simulator).
const SERVER = pathToFileURL(resolve(__dirname, '..', '..', 'scripts', 'e2e-server.mjs')).href;

async function until(check: () => boolean | Promise<boolean>, timeout = 10_000) {
  const start = Date.now();
  while (!await check()) { if (Date.now() - start > timeout) throw new Error('Timed out'); await sleep(50); }
}

test('e2e backend: simulator, LED with ACK, typed command, owner events, clock, WEB_APP_ROOT app ↔ legacy', { timeout: 240_000 }, async t => {
  const { startE2eServer } = await import(SERVER);
  const server = await startE2eServer({ env: { LED_ACK_RESEND_MS: '400', LED_ACK_TIMEOUT_MS: '1500' } });
  t.after(() => server.stop());
  const { baseUrl, sim } = server;
  const device = encodeURIComponent(sim.deviceId);
  try {
    // Pages: legacy by default; the new app is served with its own CSP.
    const dashboard = await fetch(`${baseUrl}/dashboard`);
    assert.equal(dashboard.status, 200);
    assert.match(await dashboard.text(), /<html/i);
    assert.match((await fetch(`${baseUrl}/app/`)).headers.get('content-security-policy')!, /script-src 'self';/);

    // Guests see the public view, accounts the full one, with the simulator online and sampling.
    const login = await server.login();
    const headers = { Authorization: `Bearer ${login.accessToken}`, 'Content-Type': 'application/json' };
    await until(async () => {
      const body = await (await fetch(`${baseUrl}/api/devices`, { headers })).json();
      return body.devices.some((d: any) => d.id === sim.deviceId && d.connected && d.sensor);
    });
    const guest = await (await fetch(`${baseUrl}/api/public/devices`)).json();
    assert.equal(guest.devices.length, 1);
    assert.notEqual(guest.devices[0].id, sim.deviceId, 'no MAC for visitors');

    // LED: confirmed by the ACK; a lost ACK answers 504 ACK_TIMEOUT; offline answers 404 DEVICE_OFFLINE.
    const led = (enabled: boolean) => fetch(`${baseUrl}/api/devices/${device}/led`, { method: 'POST', headers, body: JSON.stringify({ enabled }) });
    const on = await led(true);
    assert.equal(on.status, 201);
    assert.equal((await on.json()).ledEnabled, true);
    assert.equal(sim.ledEnabled, true);
    sim.ackMode = 'drop';
    const lost = await led(false);
    assert.equal(lost.status, 504);
    assert.equal((await lost.json()).code, 'ACK_TIMEOUT');
    sim.ackMode = 'ok';

    // Typed command through the Ollama stub.
    await sleep(300);
    const text = await fetch(`${baseUrl}/api/devices/${device}/text`, { method: 'POST', headers, body: JSON.stringify({ text: 'bật đèn giúp anh' }) });
    assert.equal(text.status, 201);
    assert.equal((await text.json()).intent, 'led_on');
    assert.ok(server.ollama.calls.some((c: any) => c.input === 'bật đèn giúp anh'));
    assert.equal(sim.ledEnabled, true);

    // Owner live channel: ready carries the cursor; events need an account.
    assert.equal((await fetch(`${baseUrl}/api/live/events`)).status, 401);
    const events = await (await fetch(`${baseUrl}/api/live/events`, { headers })).json();
    assert.equal(events.reset, true);
    const ws = new WebSocket(server.liveWsUrl);
    const messages: any[] = [];
    ws.on('message', data => messages.push(JSON.parse(data.toString())));
    await new Promise(done => ws.once('open', done));
    ws.send(JSON.stringify({ type: 'auth', token: login.accessToken }));
    await until(() => messages.some(m => m.type === 'devices'));
    assert.ok('cursor' in messages.find(m => m.type === 'ready'));
    ws.close();

    // e2e clock (AIOT_E2E=1, localhost only).
    const clock = await (await fetch(`${baseUrl}/__test/clock`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ advanceMs: 3_600_000 }) })).json();
    assert.equal(clock.offsetMs, 3_600_000);

    // Busy: a voice turn in progress (slow speech recognition) refuses the LED with 409 DEVICE_BUSY.
    server.bridge.configure({ delayMs: 2500, transcript: 'trợ lý ơi mấy giờ rồi' });
    sim.speak();
    await until(async () => {
      const response = await led(true);
      return response.status === 409 && (await response.json()).code === 'DEVICE_BUSY';
    }, 4000);
    server.bridge.configure({ delayMs: 0 });
    await until(async () => (await led(true)).status === 201, 20_000);

    // Device offline: closing the simulator.
    await sim.close();
    await until(async () => (await led(true)).status === 404);
    await sim.start();

    // No WEB_APP_ROOT: the new app is the default. Back to legacy with one restart, then app again; data survives.
    for (const path of ['/', '/dashboard', '/mobile']) {
      const response = await fetch(`${baseUrl}${path}`, { redirect: 'manual' });
      assert.equal(response.status, 302, path);
      assert.equal(response.headers.get('location'), '/app/', path);
    }
    assert.equal((await server.login()).user.username, server.owner.username);
    await until(() => sim.connected);
    await server.restart({ webAppRoot: 'legacy' });
    const back = await fetch(`${baseUrl}/dashboard`, { redirect: 'manual' });
    assert.equal(back.status, 200);
    assert.equal((await fetch(`${baseUrl}/`, { redirect: 'manual' })).headers.get('location'), '/dashboard');
    await server.restart({ webAppRoot: 'app' });
    assert.equal((await fetch(`${baseUrl}/mobile`, { redirect: 'manual' })).headers.get('location'), '/app/');
    assert.equal((await server.login()).user.username, server.owner.username);
  } catch (error) {
    console.error(server.logTail(60));
    throw error;
  }
});
