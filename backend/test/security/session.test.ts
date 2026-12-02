import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { LogoutHooks } from '../../src/web/session/logout-hooks';
import { personas, request, startApp, ACCOUNT, OWNER } from './app';

const cookieOf = (response: { headers: Headers }) => {
  const header = response.headers.get('set-cookie') ?? '';
  const value = /__Secure-aiot_rt=([^;]*)/.exec(header)?.[1];
  return { header, value, pair: value ? `__Secure-aiot_rt=${value}` : '' };
};

test('web login sets the refresh cookie (HttpOnly, Secure, SameSite=Strict, Path=/api/auth/web) and keeps it out of the body', async t => {
  const { app, url, origin } = await startApp(t);
  await personas(app);
  const login = await request(`${url}/api/auth/web/login`, { method: 'POST', origin, body: OWNER });
  assert.equal(login.status, 200);
  const { header, value } = cookieOf(login);
  assert.ok(value && value.length > 30);
  assert.match(header, /HttpOnly/i);
  assert.match(header, /Secure/);
  assert.match(header, /SameSite=Strict/i);
  assert.match(header, /Path=\/api\/auth\/web(;|$)/);
  assert.match(header, /Max-Age=2592000/);
  assert.equal(login.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Object.keys(login.body).sort(), ['accessToken', 'expiresIn', 'user']);
  assert.equal(login.body.expiresIn, 900);
  assert.equal(login.text.includes(value!), false, 'refresh token never in the body');
  assert.equal((await request(`${url}/api/auth/me`, { token: login.body.accessToken })).body.user.username, OWNER.username);
});

test('refresh rotates the cookie; concurrent refreshes rotate once; reusing an old cookie revokes the whole sign-in', async t => {
  const { app, url, origin } = await startApp(t);
  await personas(app);
  const login = await request(`${url}/api/auth/web/login`, { method: 'POST', origin, body: OWNER });
  const first = cookieOf(login);

  const refresh = (cookie: string) => request(`${url}/api/auth/web/refresh`, { method: 'POST', origin, cookie,
    headers: { 'User-Agent': 'tab-test' } });
  // Two tabs refresh with the same cookie at the same moment: one rotation, same new tokens.
  const [a, b] = await Promise.all([refresh(first.pair), refresh(first.pair)]);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.equal(cookieOf(a).value, cookieOf(b).value);
  assert.notEqual(cookieOf(a).value, first.value, 'rotated');
  assert.equal(a.body.accessToken, b.body.accessToken);
  const second = cookieOf(a);
  // The same browser repeating right after (request already on its way) still gets the same result.
  assert.equal(cookieOf(await refresh(first.pair)).value, second.value);
  // The previous access token stays valid until it expires (same sign-in).
  assert.equal((await request(`${url}/api/auth/me`, { token: login.body.accessToken })).status, 200);

  const third = await refresh(second.pair);
  assert.equal(third.status, 200);
  // Another client presenting an old cookie (stolen): the whole family dies, including the newest.
  const stolen = await request(`${url}/api/auth/web/refresh`, { method: 'POST', origin, cookie: second.pair, headers: { 'User-Agent': 'attacker' } });
  assert.equal(stolen.status, 401);
  assert.equal(stolen.body.code, 'UNAUTHENTICATED');
  assert.match(cookieOf(stolen).header, /__Secure-aiot_rt=;/, 'cookie cleared');
  assert.equal((await refresh(cookieOf(third).pair)).status, 401, 'newest cookie revoked too');
  assert.equal((await request(`${url}/api/auth/me`, { token: third.body.accessToken })).status, 401, 'access tokens of that sign-in end');
  // Other sign-ins of the same account are not touched.
  const other = await request(`${url}/api/auth/web/login`, { method: 'POST', origin, body: OWNER });
  assert.equal((await refresh(cookieOf(other).pair)).status, 200);
  assert.equal((await request(`${url}/api/auth/web/refresh`, { method: 'POST', origin })).status, 401, 'no cookie');
});

test('Origin/CSRF: cookie endpoints need this site\'s Origin; tunnel origin accepted; WEB_ALLOWED_ORIGINS for dev', async t => {
  const { app, url, origin, port } = await startApp(t);
  await personas(app);
  const login = (headers: Record<string, string>, originHeader: string | null) =>
    request(`${url}/api/auth/web/login`, { method: 'POST', origin: originHeader, body: OWNER, headers });
  for (const [name, originHeader, headers] of [
    ['missing Origin', null, {}], ['foreign site', 'https://evil.example', {}], ['null origin', 'null', {}],
    ['other port', `http://127.0.0.1:${port + 1}`, {}], ['https while served on http', `https://127.0.0.1:${port}`, {}],
    ['cross-site fetch', origin, { 'Sec-Fetch-Site': 'cross-site' }],
  ] as const) {
    const response = await login(headers as Record<string, string>, originHeader);
    assert.equal(response.status, 403, name);
    assert.equal(response.body.code, 'FORBIDDEN', name);
    assert.equal(cookieOf(response).value, undefined, `${name}: no cookie`);
  }
  assert.equal((await login({ 'Sec-Fetch-Site': 'same-origin' }, origin)).status, 200);
  // Through the tunnel (cloudflared on this machine): Host is the public name, X-Forwarded-Proto https.
  const tunnel = { Host: 'phong.example.org', 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '203.0.113.9' };
  assert.equal((await login(tunnel, 'https://phong.example.org')).status, 200);
  assert.equal((await login(tunnel, 'http://phong.example.org')).status, 403);
  // Refresh and logout are checked the same way.
  assert.equal((await request(`${url}/api/auth/web/refresh`, { method: 'POST', origin: 'https://evil.example' })).status, 403);
  assert.equal((await request(`${url}/api/auth/web/logout`, { method: 'POST' })).status, 403);
  process.env.WEB_ALLOWED_ORIGINS = 'http://localhost:5173';
  t.after(() => { delete process.env.WEB_ALLOWED_ORIGINS; });
  assert.equal((await login({ 'Sec-Fetch-Site': 'same-site' }, 'http://localhost:5173')).status, 200);
});

test('logout: revokes the sign-in, its access token gets 401, its live socket closes, the Push hook runs', async t => {
  const { app, url, origin, port } = await startApp(t);
  await personas(app);
  const hooked: any[] = [];
  app.get(LogoutHooks).register(context => { hooked.push(context); });
  app.get(LogoutHooks).register(() => { throw new Error('a broken hook must not block logout'); });
  const login = await request(`${url}/api/auth/web/login`, { method: 'POST', origin, body: ACCOUNT });
  const other = await request(`${url}/api/auth/web/login`, { method: 'POST', origin, body: ACCOUNT });

  const open = async (token: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/live`, { headers: { Origin: origin } });
    const messages: any[] = [];
    let closed: number | undefined;
    ws.on('message', data => messages.push(JSON.parse(data.toString())));
    ws.on('close', code => { closed = code; });
    await new Promise(resolve => ws.once('open', resolve));
    ws.send(JSON.stringify({ type: 'auth', token }));
    while (!messages.some(m => m.type === 'ready')) await sleep(10);
    return { messages, closed: () => closed };
  };
  const mine = await open(login.body.accessToken);
  const theirs = await open(other.body.accessToken);

  const logout = await request(`${url}/api/auth/web/logout`, { method: 'POST', origin, cookie: cookieOf(login).pair,
    body: { pushEndpoint: 'https://fcm.googleapis.com/fcm/send/abc' } });
  assert.equal(logout.status, 200);
  assert.match(cookieOf(logout).header, /__Secure-aiot_rt=;.*(Expires=Thu, 01 Jan 1970|Max-Age=0)/i);
  assert.equal((await request(`${url}/api/auth/me`, { token: login.body.accessToken })).status, 401);
  assert.equal((await request(`${url}/api/auth/web/refresh`, { method: 'POST', origin, cookie: cookieOf(login).pair })).status, 401);
  for (let i = 0; i < 100 && mine.closed() === undefined; i++) await sleep(10);
  assert.equal(mine.closed(), 4401, 'live socket of that sign-in closed');
  assert.equal(theirs.closed(), undefined, 'another sign-in stays connected');
  assert.equal((await request(`${url}/api/auth/me`, { token: other.body.accessToken })).status, 200);
  assert.equal(hooked.length, 1);
  assert.equal(hooked[0].pushEndpoint, 'https://fcm.googleapis.com/fcm/send/abc');
  assert.ok(hooked[0].familyId && hooked[0].userId);
  // Logging out twice, or without a cookie, is harmless.
  assert.equal((await request(`${url}/api/auth/web/logout`, { method: 'POST', origin, cookie: cookieOf(login).pair })).status, 200);
  assert.equal(hooked.length, 1);
});

test('login limits answer 429 (5 failures per name and address, 20 per address); setup only on this machine', async t => {
  const { app, url, origin } = await startApp(t);
  await personas(app);
  const attempt = (username: string, password: string, ip: string, web = true) =>
    request(`${url}/api/auth/${web ? 'web/' : ''}login`, { method: 'POST', origin, body: { username, password },
      headers: { 'X-Forwarded-For': ip } });
  for (let i = 0; i < 5; i++) assert.equal((await attempt(OWNER.username, 'wrong-password', '198.51.100.1', i % 2 === 0)).status, 401);
  const locked = await attempt(OWNER.username, OWNER.password, '198.51.100.1');
  assert.equal(locked.status, 429);
  assert.equal(locked.body.code, 'RATE_LIMITED');
  assert.equal((await attempt(OWNER.username, OWNER.password, '198.51.100.2')).status, 200, 'another address is not locked');
  for (let i = 0; i < 20; i++) await attempt(`user${i}`, 'wrong-password', '198.51.100.3');
  assert.equal((await attempt(ACCOUNT.username, ACCOUNT.password, '198.51.100.3')).status, 429, 'address locked across names');

  const setup = await request(`${url}/api/auth/setup`, { method: 'POST', body: { username: 'x-owner', password: 'x-password-123' },
    headers: { 'X-Forwarded-For': '203.0.113.7' } });
  assert.equal(setup.status, 403, 'not through a tunnel');
});

test('an old member/guest account cannot keep its old session after the single-account upgrade', async t => {
  const { app } = await startApp(t);
  const { auth } = await personas(app);
  const { db } = await auth.storage();
  const old = await auth.login(ACCOUNT.username, ACCOUNT.password);
  await db.query(`UPDATE "aiot_users" SET "role" = 'member' WHERE "username" = ?`, [ACCOUNT.username]);
  await (auth as any).unifyAccounts();
  assert.equal(await auth.authenticate(old.accessToken), undefined, 'token version bumped: sign in again');
});
