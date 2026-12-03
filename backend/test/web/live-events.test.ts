import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthService } from '../../src/auth/auth.service';
import { AuthGuard } from '../../src/auth/auth.guard';
import { LiveHub } from '../../src/network/live';
import { LIVE_BUFFER_SIZE, LiveEvents } from '../../src/web/live/live-events';
import { WebCoreModule } from '../../src/web/web.module';
import { boot, call } from './helpers';

process.env.AUTH_DB_FILE = ':memory:';
delete process.env.DATABASE_URL;
delete process.env.OWNER_USERNAME;

test('cursor: after returns newer events, a stale or foreign cursor answers reset', () => {
  const events = new LiveEvents();
  assert.deepEqual(events.since(undefined), { reset: true, events: [], cursor: null }, 'no cursor yet');
  const first = events.publish({ type: 'schedule.changed', deviceId: 'd1', refId: 's1' });
  const second = events.publish({ type: 'conversation.created', deviceId: 'd2' });
  assert.match(first.eventId, /^[0-9a-z]+-1$/);
  assert.ok(!Number.isNaN(Date.parse(first.at)));
  assert.deepEqual(events.since(undefined), { reset: true, events: [], cursor: second.eventId }, 'a new client starts at the cursor');
  assert.deepEqual(events.since(first.eventId), { reset: false, events: [second], cursor: second.eventId });
  assert.deepEqual(events.since(second.eventId).events, []);
  assert.deepEqual(events.since(first.eventId, e => e.deviceId === 'd1').events, [], 'filtered by device access');
  assert.equal(events.since('zzzz-1').reset, true, 'cursor of another server run');
  assert.equal(events.since(`${first.eventId.split('-')[0]}-99`).reset, true, 'cursor from the future');
  assert.equal(events.since('garbage').reset, true);
  assert.throws(() => events.publish({ type: 'nope' as any, deviceId: null }), /Unknown live event type/);

  for (let i = 0; i < LIVE_BUFFER_SIZE + 10; i++) events.publish({ type: 'rule.ran', deviceId: 'd1' });
  assert.equal(events.since(first.eventId).reset, true, 'older than the 500-event buffer');
  const page = events.since(`${first.eventId.split('-')[0]}-${2 + 11}`);
  assert.equal(page.reset, false);
  assert.equal(page.events.length, LIVE_BUFFER_SIZE - 1);
});

@Global() @Module({ providers: [AuthService], exports: [AuthService] })
class AuthStub {}
@Module({ imports: [AuthStub, WebCoreModule], providers: [{ provide: APP_GUARD, useClass: AuthGuard }] })
class EventsModule {}

test('GET /api/live/events needs an account and filters by the caller\'s devices', async t => {
  const { app, url } = await boot(t, EventsModule);
  const auth = app.get(AuthService);
  await auth.setup({ username: 'owner', password: 'owner-pass-123' });
  await auth.touchDevice('desk');
  const { accessToken } = await auth.login('owner', 'owner-pass-123');
  const headers = { Authorization: `Bearer ${accessToken}` };
  const events = app.get(LiveEvents);

  assert.equal((await call(`${url}/api/live/events`)).status, 401);
  const start = await call(`${url}/api/live/events`, { headers });
  assert.deepEqual(start.body, { reset: true, events: [], cursor: null });
  const mine = events.publish({ type: 'alert.opened', deviceId: 'desk' });
  events.publish({ type: 'alert.opened', deviceId: 'someone-else' });
  const settings = events.publish({ type: 'settings.changed', deviceId: null });
  const page = await call(`${url}/api/live/events?after=${encodeURIComponent(start.body.cursor ?? `${mine.eventId.split('-')[0]}-0`)}`, { headers });
  assert.equal(page.status, 200);
  assert.deepEqual(page.body.events.map((e: any) => e.eventId), [mine.eventId, settings.eventId]);
  assert.equal(page.body.cursor, settings.eventId);
  const bad = await call(`${url}/api/live/events?after=${'x'.repeat(80)}`, { headers });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, 'VALIDATION');
});

test('LiveHub sends { type: "event", event } to signed-in clients of that device, never to visitors', async t => {
  const auth = new AuthService();
  await auth.ready();
  await auth.setup({ username: 'owner', password: 'owner-pass-123' });
  await auth.touchDevice('desk');
  const { accessToken } = await auth.login('owner', 'owner-pass-123');
  const devices = { visibleDevices: async () => [{ id: 'desk', connected: true }], publicDevices: async () => [{ id: 'opaque' }] };
  const events = new LiveEvents();
  const hub = new LiveHub(auth, devices as any, events);
  const http = createServer();
  hub.attach(http);
  http.listen(0, '127.0.0.1'); await once(http, 'listening');
  t.after(async () => { hub.onModuleDestroy(); await new Promise(resolve => http.close(resolve)); await auth.onModuleDestroy(); });
  const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/api/live`;

  const open = async (hello: unknown) => {
    const ws = new WebSocket(url);
    const messages: any[] = [];
    ws.on('message', data => messages.push(JSON.parse(data.toString())));
    await once(ws, 'open');
    ws.send(JSON.stringify(hello));
    const started = Date.now();
    while (!messages.some(m => m.type === 'devices')) { if (Date.now() - started > 3000) throw new Error('no snapshot'); await sleep(10); }
    return { ws, messages };
  };
  const owner = await open({ type: 'auth', token: accessToken });
  const guest = await open({ type: 'guest' });
  assert.equal(owner.messages.find(m => m.type === 'ready').cursor, null, 'ready carries the cursor');

  const event = events.publish({ type: 'schedule.ran', deviceId: 'desk', refId: 'sch-1' });
  events.publish({ type: 'schedule.ran', deviceId: 'not-mine' });
  await sleep(100);
  assert.deepEqual(owner.messages.filter(m => m.type === 'event'), [{ type: 'event', event }]);
  assert.equal(guest.messages.some(m => m.type === 'event'), false);
  owner.ws.close(); guest.ws.close();
});
