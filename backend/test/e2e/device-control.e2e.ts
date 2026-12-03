import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

// DK on the real NestJS app: diagnostics in the owner view, LED idempotency, local music, typed text.
const SERVER = pathToFileURL(resolve(__dirname, '..', '..', 'scripts', 'e2e-server.mjs')).href;

async function until(check: () => boolean | Promise<boolean>, timeout = 10_000) {
  const start = Date.now();
  while (!await check()) { if (Date.now() - start > timeout) throw new Error('Timed out'); await sleep(50); }
}

test('e2e DK: diagnostics, LED with idempotency, music play/stop, busy and offline answers', { timeout: 240_000 }, async t => {
  const { startE2eServer } = await import(SERVER);
  const server = await startE2eServer({ env: { LED_ACK_RESEND_MS: '400', LED_ACK_TIMEOUT_MS: '1500' } });
  t.after(() => server.stop());
  const { baseUrl, sim } = server;
  const device = encodeURIComponent(sim.deviceId);
  let login = await server.login();
  let auth = { Authorization: `Bearer ${login.accessToken}`, 'Content-Type': 'application/json' };
  const devices = async () => (await (await fetch(`${baseUrl}/api/devices`, { headers: auth })).json()).devices as any[];
  const mineNow = async () => (await devices()).find(d => d.id === sim.deviceId);
  const post = (path: string, body: unknown, key: string | null = randomUUID()) => fetch(`${baseUrl}/api/devices/${device}/${path}`, {
    method: 'POST', headers: { ...auth, ...(key ? { 'Idempotency-Key': key } : {}) }, body: JSON.stringify(body) });
  await until(async () => { const d = await mineNow(); return !!(d?.connected && d.sensor && d.rssiDbm != null); });

  // Owner snapshot carries diagnostics; guests never do.
  const mine = await mineNow();
  assert.equal(mine.rssiDbm, -58);
  assert.equal(typeof mine.uptimeMs, 'number');
  assert.equal(mine.bootAtEstimated, true);
  assert.ok(mine.bootAt && mine.sampledAt);
  const guest = JSON.stringify(await (await fetch(`${baseUrl}/api/public/devices`)).json());
  assert.equal(mine.ledAckAt, null, 'no LED ACK yet');
  for (const field of ['rssiDbm', 'uptimeMs', 'bootAt', 'resetReason', 'sampledAt', 'playing', 'ledAckAt']) assert.ok(!guest.includes(field), `guest view must not have ${field}`);

  // A reconnect with uptime still increasing is not a boot; a reboot reports the new reason.
  const bootBefore = mine.bootAt;
  await sim.reconnect();
  await until(async () => (await mineNow())?.connected === true);
  await sleep(2500);
  assert.equal((await mineNow()).bootAt, bootBefore, 'reconnect is not a boot');
  await sim.reboot(9);
  await until(async () => String((await mineNow())?.resetReason).includes('brownout'), 15_000);
  assert.notEqual((await mineNow()).bootAt, bootBefore);

  // LED: the same Idempotency-Key runs once and replays the answer.
  const key = randomUUID();
  const sent = Date.now();
  const first = await post('led', { enabled: true }, key);
  assert.equal(first.status, 201);
  // G1 measuring mode: the owner view stamps when the ACK arrived.
  const ackAt = Date.parse((await mineNow()).ledAckAt);
  assert.ok(ackAt >= sent && ackAt <= Date.now(), 'ledAckAt is the ACK receive time');
  const second = await post('led', { enabled: true }, key);
  assert.equal(second.headers.get('idempotent-replayed'), 'true');
  assert.equal((await second.json()).ledEnabled, true);
  assert.equal(sim.ledEnabled, true);
  // Lost ACK: 504 ACK_TIMEOUT. The legacy call without the header still works afterwards.
  sim.ackMode = 'drop';
  const lost = await post('led', { enabled: false });
  assert.equal(lost.status, 504);
  assert.equal((await lost.json()).code, 'ACK_TIMEOUT');
  sim.ackMode = 'ok';
  assert.equal((await post('led', { enabled: false }, null)).status, 201);
  assert.equal((await mineNow()).ledEnabled, false);

  // Music: needs a key, lists the library, plays one song once, refuses a second, stops the current one.
  assert.equal((await post('music/play', { trackId: 'nhac-nen' }, null)).status, 400);
  const listing = await (await fetch(`${baseUrl}/api/devices/${device}/music/tracks`, { headers: auth })).json();
  assert.deepEqual(listing.tracks.map((x: any) => x.id).sort(), ['chuong-thu', 'nhac-nen']);
  assert.equal(listing.playing, null);
  assert.equal((await post('music/play', { trackId: 'khong-co' })).status, 404);
  const playKey = randomUUID();
  const play = await post('music/play', { trackId: 'nhac-nen' }, playKey);
  assert.equal(play.status, 201);
  const playing = await play.json();
  assert.equal(playing.trackId, 'nhac-nen');
  const again = await post('music/play', { trackId: 'nhac-nen' }, playKey);
  assert.equal(again.headers.get('idempotent-replayed'), 'true');
  assert.equal((await again.json()).playbackId, playing.playbackId, 'double click: one playback');
  const busy = await post('music/play', { trackId: 'chuong-thu' });
  assert.equal(busy.status, 409);
  assert.equal((await busy.json()).code, 'DEVICE_BUSY');
  assert.equal((await post('led', { enabled: true })).status, 409, 'LED waits while music plays');
  assert.equal((await mineNow()).playing?.trackId, 'nhac-nen');
  // A stale stop does nothing; the right one ends the current playback.
  const stale = await (await post('music/stop', { playbackId: randomUUID() })).json();
  assert.equal(stale.stopped, false);
  const stop = await (await post('music/stop', { playbackId: playing.playbackId })).json();
  assert.equal(stop.stopped, true);
  await until(async () => (await mineNow())?.playing === null);
  assert.equal((await (await post('music/stop', {})).json()).stopped, false, 'nothing playing is not an error');
  assert.equal((await post('led', { enabled: true })).status, 201, 'board is free again');

  // Typed text goes through the Ollama stub; offline answers 404 DEVICE_OFFLINE for every command.
  const beforeText = Date.parse((await mineNow()).ledAckAt);
  const text = await post('text', { text: 'bật đèn giúp anh' });
  assert.equal(text.status, 201);
  assert.equal((await text.json()).intent, 'led_on');
  // LG2: a change through the voice/typed path stamps "Lần đổi gần nhất" too, and it survives a backend restart.
  await until(async () => Date.parse((await mineNow()).ledAckAt) > beforeText);
  const lastChange = (await mineNow()).ledAckAt;
  await server.restart();
  login = await server.login();
  auth = { Authorization: `Bearer ${login.accessToken}`, 'Content-Type': 'application/json' };
  await until(async () => (await mineNow())?.connected === true);
  assert.equal((await mineNow()).ledAckAt, lastChange, 'ledAckAt restored from web_led_acks');
  await sim.close();
  await until(async () => (await mineNow())?.connected === false);
  for (const [path, body] of [['led', { enabled: true }], ['music/play', { trackId: 'nhac-nen' }], ['text', { text: 'xin chào' }]] as const) {
    const response = await post(path, body);
    assert.equal(response.status, 404, path);
    assert.equal((await response.json()).code, 'DEVICE_OFFLINE');
  }
  assert.equal((await post('music/stop', {})).status, 404);
  // The last diagnostics and the last reading (marked stale) stay visible while the board is offline.
  assert.ok((await mineNow()).sampledAt);
  assert.equal((await mineNow()).sensor?.stale, true);
  assert.equal(typeof (await mineNow()).sensor?.temperature, 'number');
  const offlineGuest = (await (await fetch(`${baseUrl}/api/public/devices`)).json()).devices[0];
  assert.equal(offlineGuest.connected, false);
  assert.equal(offlineGuest.sensor?.stale, true);
});
