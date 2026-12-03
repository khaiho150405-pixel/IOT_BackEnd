import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthService } from '../../src/auth/auth.service';
import type { AuthUser } from '../../src/auth/auth.service';
import { DatabaseService } from '../../src/web/db/database.service';
import { LogoutHooks } from '../../src/web/session/logout-hooks';
import { checkPushEndpoint, isBlockedAddress, PushEndpointError } from '../../src/web/push/endpoint';
import type { Resolver } from '../../src/web/push/endpoint';
import { sendPushRequest } from '../../src/web/push/sender';
import { LOCK_SCREEN_TITLE, PushService } from '../../src/web/push/push.service';
import type { AlertEventRow } from '../../src/web/alerts/entities';
import { startPushServiceStub } from '../support/stubs/push-service';
import { personas, request, startApp } from '../security/app';

const PUBLIC: Resolver = async () => [{ address: '142.250.66.10', family: 4 }];
const resolveTo = (...addresses: string[]): Resolver => async () => addresses.map(address => ({ address, family: address.includes(':') ? 6 : 4 }));
const refused = (message: RegExp) => (error: unknown) => error instanceof PushEndpointError && message.test(error.message);

function useEnv(t: test.TestContext, change: Record<string, string | undefined>) {
  const saved = Object.fromEntries(Object.keys(change).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(change)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  t.after(() => { for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
}

const alert = (id = 'a-1'): AlertEventRow => ({ id, deviceId: 'esp-1', kind: 'temperature_high', state: 'open', message: 'Nhiệt độ 36 °C vượt 35 °C',
  value: 36, threshold: 35, openedAt: new Date(), closedAt: null, closeValue: null, closeReason: null, delivery: null, deliveredAt: null });
const user = (id: string): AuthUser => ({ id, username: id, displayName: id, role: 'admin' as AuthUser['role'], expiresAt: null });

test('endpoint check: only https on 443 to a known push service, never an internal address', async () => {
  const env = {};
  for (const endpoint of ['https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x',
    'https://db5p.notify.windows.com/w/?token=x', 'https://web.push.apple.com/QOabc']) {
    const checked = await checkPushEndpoint(endpoint, { env, resolve: PUBLIC });
    assert.equal(checked.address, '142.250.66.10');
  }
  await assert.rejects(checkPushEndpoint('http://fcm.googleapis.com/fcm/send/abc', { env, resolve: PUBLIC }), refused(/HTTPS/));
  await assert.rejects(checkPushEndpoint('https://fcm.googleapis.com:8443/fcm/send/abc', { env, resolve: PUBLIC }), refused(/443/));
  await assert.rejects(checkPushEndpoint('https://evil.example.com/push', { env, resolve: PUBLIC }), refused(/không được hỗ trợ/));
  await assert.rejects(checkPushEndpoint('https://fcm.googleapis.com.evil.example/x', { env, resolve: PUBLIC }), refused(/không được hỗ trợ/));
  await assert.rejects(checkPushEndpoint('https://notify.windows.com.attacker.io/x', { env, resolve: PUBLIC }), refused(/không được hỗ trợ/));
  await assert.rejects(checkPushEndpoint('https://10.0.0.5/push', { env, resolve: PUBLIC }), refused(/không được hỗ trợ/));
  await assert.rejects(checkPushEndpoint('https://[::1]/push', { env, resolve: PUBLIC }), refused(/không được hỗ trợ/));
  await assert.rejects(checkPushEndpoint('https://user:pw@fcm.googleapis.com/x', { env, resolve: PUBLIC }), refused(/tài khoản/));
  await assert.rejects(checkPushEndpoint('http://127.0.0.1:4000/push', { env, resolve: PUBLIC }), refused(/HTTPS/), 'local fake service only with AIOT_E2E=1');
  await assert.rejects(checkPushEndpoint('not a url', { env }), refused(/không hợp lệ/));
  await assert.rejects(checkPushEndpoint('https://fcm.googleapis.com/' + 'x'.repeat(1100), { env, resolve: PUBLIC }), refused(/không hợp lệ/));
  // A known host whose DNS answers an internal address (rebinding, poisoned resolver) is refused.
  for (const address of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '192.168.1.10', '172.20.0.1', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:192.168.1.1']) {
    await assert.rejects(checkPushEndpoint('https://fcm.googleapis.com/fcm/send/abc', { env, resolve: resolveTo(address) }), refused(/nội bộ/), address);
  }
  await assert.rejects(checkPushEndpoint('https://fcm.googleapis.com/fcm/send/abc', { env, resolve: resolveTo('142.250.66.10', '10.0.0.1') }), refused(/nội bộ/));
  // Error messages never repeat the endpoint.
  await assert.rejects(checkPushEndpoint('https://evil.example.com/secret-token', { env }), (error: Error) => !error.message.includes('secret-token'));
  // The e2e fake service on this machine, only with AIOT_E2E=1.
  assert.equal((await checkPushEndpoint('http://127.0.0.1:4000/push/x', { env: { AIOT_E2E: '1' } })).address, '127.0.0.1');
  assert.equal(isBlockedAddress('8.8.8.8'), false);
  assert.equal(isBlockedAddress('2001:4860:4860::8888'), false);
});

test('sender: a redirect is never followed, and the request goes to the checked address (no second DNS lookup)', async t => {
  const target = await startPushServiceStub();
  const elsewhere = await startPushServiceStub();
  t.after(async () => { await target.close(); await elsewhere.close(); });
  target.configure({ status: 301, location: `${elsewhere.url}/stolen` });
  const url = new URL(`${target.url}/push/x`);
  const answer = await sendPushRequest({ url, address: '127.0.0.1', family: 4 }, { method: 'POST', headers: { TTL: 60 }, body: Buffer.from('x') });
  assert.equal(answer.status, 301);
  assert.equal(target.requests.length, 1);
  assert.equal(elsewhere.requests.length, 0, 'the redirect was not followed');
  // Host name that does not resolve at all: the pinned address is used, DNS is never asked.
  target.configure({ status: 201 });
  const pinned = new URL(`http://push-service.invalid:${new URL(target.url).port}/push/y`);
  assert.equal((await sendPushRequest({ url: pinned, address: '127.0.0.1', family: 4 }, { method: 'POST', headers: {}, body: null })).status, 201);
  assert.equal(target.requests.at(-1)!.path, '/push/y');
});

async function service(t: test.TestContext, dbFile = ':memory:') {
  useEnv(t, { AUTH_DB_FILE: dbFile, DATABASE_URL: undefined, AUTH_JWT_SECRET: undefined });
  const auth = new AuthService();
  await auth.ready();
  t.after(() => auth.onModuleDestroy());
  const hooks = new LogoutHooks();
  const push = new PushService(new DatabaseService(auth), hooks);
  push.onModuleInit();
  return { auth, hooks, push };
}

test('VAPID keys are made once in the data folder (mode 600), never with the public key answer', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'aiot-push-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = await service(t, join(dir, 'aiot.sqlite'));
  const { publicKey } = await first.push.publicKey();
  assert.match(publicKey, /^[A-Za-z0-9_-]{87}$/);
  const file = join(dir, 'push-vapid.json');
  assert.ok(existsSync(file));
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(saved.publicKey, publicKey);
  assert.ok(saved.privateKey && !JSON.stringify(await first.push.publicKey()).includes(saved.privateKey));
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o077, 0, 'only the backend user can read it');
  const again = new PushService(new DatabaseService(first.auth));
  assert.equal((await again.publicKey()).publicKey, publicKey, 'same key after a restart');
});

test('sending: one RFC 8291 aes128gcm request with VAPID, lock screen says only "Có cảnh báo phòng"; 410 removes the subscription', async t => {
  useEnv(t, { AIOT_E2E: '1' });
  const stub = await startPushServiceStub();
  t.after(() => stub.close());
  const { push } = await service(t);
  const phone = stub.subscriber('phone');
  const view = await push.subscribe(user('u1'), 'family-1', 'https://aiot.local', phone.json());
  assert.deepEqual(Object.keys(view).sort(), ['createdAt', 'id', 'lastSuccessAt', 'status']);
  assert.ok(!JSON.stringify(view).includes(phone.endpoint) && !JSON.stringify(view).includes(phone.keys.p256dh));

  assert.equal(await push.sendAlert(alert()), 1);
  assert.equal(stub.requests.length, 1);
  const [sent] = stub.requests;
  assert.equal(sent.path, '/push/phone');
  assert.equal(sent.headers['content-encoding'], 'aes128gcm');
  assert.equal(sent.headers['content-type'], 'application/octet-stream');
  assert.ok(Number(sent.headers.ttl) > 0);
  const { publicKey } = await push.publicKey();
  assert.match(String(sent.headers.authorization), new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${publicKey}$`));
  const message = JSON.parse(phone.decrypt(sent.body));
  assert.equal(message.title, LOCK_SCREEN_TITLE);
  assert.ok(!JSON.stringify(message).includes('36'), 'no sensor value on the lock screen');
  assert.equal((await push.get(user('u1'), view.id)).lastSuccessAt !== null, true);

  // A failing service keeps the subscription (retried next time); 410 Gone removes it.
  stub.configure({ status: 500 });
  assert.equal(await push.sendAlert(alert('a-2')), 0);
  assert.equal((await push.get(user('u1'), view.id)).status, 'failing');
  stub.configure({ status: 410 });
  assert.equal(await push.sendAlert(alert('a-3')), 0);
  await assert.rejects(push.get(user('u1'), view.id), /Không có đăng ký/);
  assert.equal(await push.sendAlert(alert('a-4')), 0);
  assert.equal(stub.requests.length, 3, 'nothing is sent to a removed subscription');
});

test('a redirecting or internal endpoint is never contacted when sending', async t => {
  const stub = await startPushServiceStub();
  const elsewhere = await startPushServiceStub();
  t.after(async () => { await stub.close(); await elsewhere.close(); });
  useEnv(t, { AIOT_E2E: '1' });
  const { push } = await service(t);
  await push.subscribe(user('u1'), undefined, 'https://aiot.local', stub.subscriber().json());
  stub.configure({ status: 307, location: `${elsewhere.url}/x` });
  assert.equal(await push.sendAlert(alert()), 0);
  assert.equal(elsewhere.requests.length, 0);
  // Same row, but the fake service is no longer allowed (AIOT_E2E off): refused before any request.
  delete process.env.AIOT_E2E;
  const before = stub.requests.length;
  assert.equal(await push.sendAlert(alert('a-2')), 0);
  assert.equal(stub.requests.length, before);
});

test('ownership: delete/get only your own subscription; logout removes the sign-in\'s subscriptions', async t => {
  useEnv(t, { AIOT_E2E: '1' });
  const stub = await startPushServiceStub();
  t.after(() => stub.close());
  const { push, hooks } = await service(t);
  const mine = await push.subscribe(user('u1'), 'family-a', 'https://aiot.local', stub.subscriber('a').json());
  const other = await push.subscribe(user('u2'), 'family-b', 'https://aiot.local', stub.subscriber('b').json());
  await assert.rejects(push.remove(user('u1'), other.id), /Không có đăng ký/);
  await assert.rejects(push.get(user('u1'), other.id), /Không có đăng ký/);
  await hooks.run({ userId: 'u1', familyId: 'family-a' });
  await assert.rejects(push.get(user('u1'), mine.id), /Không có đăng ký/);
  assert.equal((await push.get(user('u2'), other.id)).status, 'active', 'another sign-in keeps its subscription');
  // Endpoint sent by the app at logout (subscribed under an older sign-in).
  const phone = stub.subscriber('c');
  const old = await push.subscribe(user('u1'), 'family-old', 'https://aiot.local', phone.json());
  await hooks.run({ userId: 'u1', familyId: 'family-new', pushEndpoint: phone.endpoint });
  await assert.rejects(push.get(user('u1'), old.id), /Không có đăng ký/);
  // Bad bodies.
  await assert.rejects(push.subscribe(user('u1'), undefined, 'x', { endpoint: phone.endpoint, keys: { p256dh: 'short', auth: 'x' } }), /không hợp lệ/);
  await assert.rejects(push.subscribe(user('u1'), undefined, 'x', { ...phone.json(), extra: 1 }));
});

test('HTTP: guests refused, the answer never carries endpoint or keys, one account cannot remove another\'s subscription', async t => {
  const { app, url } = await startApp(t);
  const { owner, account } = await personas(app);
  const stub = await startPushServiceStub();
  t.after(() => stub.close());
  useEnv(t, { AIOT_E2E: '1' });
  const phone = stub.subscriber('owner-phone');
  const key = (n: number) => ({ 'Idempotency-Key': `push-test-key-${n.toString().padStart(4, '0')}` });
  for (const [method, path] of [['GET', '/api/push/public-key'], ['POST', '/api/push/subscriptions'], ['GET', '/api/push/subscriptions/x'], ['DELETE', '/api/push/subscriptions/x']])
    assert.equal((await request(`${url}${path}`, { method, body: method === 'POST' ? phone.json() : undefined, headers: key(1) })).status, 401, `${method} ${path}`);

  const publicKey = await request(`${url}/api/push/public-key`, { token: owner.accessToken });
  assert.equal(publicKey.status, 200);
  assert.deepEqual(Object.keys(publicKey.body), ['publicKey']);
  const created = await request(`${url}/api/push/subscriptions`, { method: 'POST', token: owner.accessToken, body: phone.json(), headers: key(2) });
  assert.equal(created.status, 201, created.text);
  assert.ok(!created.text.includes(phone.endpoint) && !created.text.includes(phone.keys.auth));
  const internal = await request(`${url}/api/push/subscriptions`, { method: 'POST', token: owner.accessToken, headers: key(3),
    body: { ...phone.json(), endpoint: 'https://evil.example.com/x' } });
  assert.equal(internal.status, 400);
  assert.equal(internal.body.code, 'VALIDATION');

  const id = created.body.id;
  assert.equal((await request(`${url}/api/push/subscriptions/${id}`, { token: account.accessToken })).status, 404);
  assert.equal((await request(`${url}/api/push/subscriptions/${id}`, { method: 'DELETE', token: account.accessToken, headers: key(4) })).status, 404);
  assert.equal((await request(`${url}/api/push/subscriptions/${id}`, { token: owner.accessToken })).status, 200, 'still there');
  assert.equal((await request(`${url}/api/push/subscriptions/${id}`, { method: 'DELETE', token: owner.accessToken, headers: key(5) })).status, 200);
  assert.equal((await request(`${url}/api/push/subscriptions/${id}`, { token: owner.accessToken })).status, 404);
});
