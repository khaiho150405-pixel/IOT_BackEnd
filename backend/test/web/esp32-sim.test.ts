import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocketServer } from 'ws';
import { AiotGateway } from '../../src/aiot/aiot.gateway';
import { AiotService } from '../../src/aiot/aiot.service';
import { HistoryStore } from '../../src/aiot/history';
import { Esp32Sim } from '../support/esp32-sim';
import { decide } from '../support/stubs/ollama';

const TOKEN = 'sim-test-token-with-at-least-24-characters';

async function until(check: () => boolean, timeout = 5000) {
  const start = Date.now();
  while (!check()) { if (Date.now() - start > timeout) throw new Error('Timed out'); await sleep(10); }
}

/** The real gateway with a fake AI, on a random port. */
async function gateway(t: test.TestContext) {
  process.env.DEVICE_TOKEN = TOKEN;
  process.env.LED_ACK_RESEND_MS = '300';
  process.env.LED_ACK_TIMEOUT_MS = '900';
  const fakeAi = { async speak() { return Buffer.alloc(3200); }, timers: undefined };
  const http = createServer();
  const gw = new AiotGateway(fakeAi as unknown as AiotService, new HistoryStore());
  gw.attach(http);
  http.listen(0, '127.0.0.1'); await once(http, 'listening');
  t.after(async () => {
    gw.onModuleDestroy(); http.closeAllConnections();
    await new Promise(resolve => http.close(resolve));
    delete process.env.LED_ACK_RESEND_MS; delete process.env.LED_ACK_TIMEOUT_MS;
  });
  return { gw, url: `ws://127.0.0.1:${(http.address() as AddressInfo).port}/aiot` };
}

test('simulator: hello and sensor packets reach the real gateway; LED ACK ok, slow, lost, mismatched', async t => {
  const { gw, url } = await gateway(t);
  const sim = new Esp32Sim({ url, token: TOKEN, deviceId: 'SIM:AA', sensorIntervalMs: 100, sensors: [{ temperature: 30.5, humidity: 70 }] });
  t.after(() => sim.close());
  await sim.start();
  await until(() => gw.dashboardDevices().some(d => d.id === 'SIM:AA' && d.sensor?.temperature === 30.5));
  assert.equal(gw.dashboardDevices()[0].ledEnabled, false);

  await gw.setDashboardLed('SIM:AA', true);
  assert.equal(sim.ledEnabled, true);
  assert.equal(gw.dashboardDevices()[0].ledEnabled, true);

  sim.ackMode = 'slow'; sim.ackDelayMs = 400;
  await gw.setDashboardLed('SIM:AA', false);
  assert.equal(gw.dashboardDevices()[0].ledEnabled, false, 'late ACK within the timeout still confirms');

  sim.ackMode = 'drop';
  await assert.rejects(gw.setDashboardLed('SIM:AA', true), /timed out/);
  assert.equal(sim.ledEnabled, true, 'the board switched but never acknowledged');

  sim.ackMode = 'mismatch';
  await assert.rejects(gw.setDashboardLed('SIM:AA', false), /mismatch/);
  sim.ackMode = 'ok';

  await sim.close();
  await until(() => !gw.dashboardDevices().some(d => d.id === 'SIM:AA'));
  await assert.rejects(gw.setDashboardLed('SIM:AA', true), /DEVICE_OFFLINE/);
});

test('simulator: reboot, reconnect without reboot, millis overflow, old firmware, freeze', async t => {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(wss, 'listening');
  const packets: any[] = [];
  let socket: any;
  wss.on('connection', ws => {
    socket = ws;
    ws.on('message', data => {
      const message = JSON.parse(data.toString());
      packets.push(message);
      if (message.type === 'hello') ws.send(JSON.stringify({ type: 'status', state: 'listening' }));
    });
  });
  const url = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}/aiot`;
  const sensors = () => packets.filter(p => p.type === 'sensor');

  const sim = new Esp32Sim({ url, token: TOKEN, sensorIntervalMs: 50, uptimeStartMs: 2 ** 32 - 120, resetReason: 4, rssi: -71, autoReconnect: false });
  t.after(async () => {
    await sim.close();
    for (const client of wss.clients) client.terminate();
    await new Promise(resolve => wss.close(resolve));
  });
  await sim.start();
  assert.deepEqual(packets[0].audio, { format: 'pcm_s16le', sample_rate: 16000, channels: 1 });
  await until(() => sensors().length >= 4);
  const first = sensors()[0];
  assert.equal(first.rssi, -71);
  assert.equal(first.reset_reason, 4);
  assert.ok(sensors().some(p => p.uptime_ms < 1000), 'millis() wrapped past 2^32');
  assert.ok(sensors().every(p => p.uptime_ms >= 0 && p.uptime_ms < 2 ** 32));

  const before = sensors().at(-1).uptime_ms;
  await sim.reconnect();
  await until(() => sensors().length >= 6);
  assert.ok(sensors().at(-1).uptime_ms > before, 'reconnect without reboot keeps counting');

  await sim.reboot(null);
  packets.length = 0;
  await until(() => sensors().length >= 1);
  assert.ok(sensors()[0].uptime_ms < 2000, 'reboot starts again near 0');
  assert.equal('reset_reason' in sensors()[0], false, 'old firmware has no reset_reason');

  let pongs = 0;
  socket.on('pong', () => pongs++);
  socket.ping(); await sleep(100);
  assert.equal(pongs, 1);
  sim.freeze();
  await sleep(60); // a packet already on the wire may still arrive
  const count = sensors().length;
  socket.ping(); await sleep(200);
  assert.equal(pongs, 1, 'no pong while frozen');
  assert.equal(sensors().length, count, 'no sensor while frozen');
  assert.equal(sim.connected, true, 'socket still open');
});

test('Ollama stub decides the fixed intents', () => {
  assert.equal(decide('bật đèn lên').intent, 'led_on');
  assert.equal(decide('tắt đèn đi').intent, 'led_off');
  assert.match(decide('mấy giờ rồi').reply, /\d{2}:\d{2}/);
  const play = decide('phát nhạc chuông thử', 'chuong-thu: Chuông thử; nhac-nen: Nhạc nền');
  assert.deepEqual([play.intent, play.trackId], ['music_play', 'chuong-thu']);
  assert.equal(decide('dừng nhạc').intent, 'music_stop');
  assert.equal(decide('xin chào').intent, 'chat');
});
