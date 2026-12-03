import test from 'node:test';
import assert from 'node:assert/strict';
import { Module } from '@nestjs/common';
import { webModules } from '../../src/web/index';
import { appModule, listRoutes, personas, request, startApp, ACCOUNT, OWNER } from './app';
import { MATRIX, Persona } from './matrix';

const key = (r: { method: string; path: string }) => `${r.method} ${r.path}`;

test('route inventory: every route declares its access and has exactly one matrix row', async () => {
  const routes = listRoutes(await appModule());
  const undeclared = routes.filter(r => r.access === 'none').map(r => `${key(r)} (${r.controller}.${r.handler})`);
  assert.deepEqual(undeclared, [], 'add @Require(...) or @Public() to these routes');

  const rows = new Map(MATRIX.map(row => [row.route, row]));
  assert.equal(rows.size, MATRIX.length, 'duplicate matrix rows');
  const missing = routes.filter(r => !rows.has(key(r))).map(key);
  assert.deepEqual(missing, [], 'add these routes to test/security/matrix.ts');
  const wrongAccess = routes.filter(r => rows.get(key(r))!.access !== r.access).map(r => `${key(r)}: ${r.access} ≠ matrix ${rows.get(key(r))!.access}`);
  assert.deepEqual(wrongAccess, []);
  const live = new Set(routes.map(key));
  const stale = MATRIX.filter(row => !row.e2eOnly && !live.has(row.route)).map(row => row.route);
  assert.deepEqual(stale, [], 'matrix rows without a route');
});

test('test-only routes exist only with AIOT_E2E=1', async () => {
  const normal = new Set(listRoutes(await appModule()).map(key));
  class E2eApp {}
  Module({ imports: webModules({ AIOT_E2E: '1' }) })(E2eApp);
  const e2e = new Map(listRoutes(E2eApp).map(r => [key(r), r]));
  for (const row of MATRIX.filter(r => r.e2eOnly)) {
    assert.equal(normal.has(row.route), false, `${row.route} must not exist in a normal run`);
    assert.equal(e2e.get(row.route)?.access, row.access, `${row.route} must exist with AIOT_E2E=1`);
  }
  assert.ok(MATRIX.some(r => r.route === 'POST /__test/clock' && r.e2eOnly));
});

test('permission matrix over REST: anon, revoked token, garbage token, account, owner', async t => {
  const { app, url, origin } = await startApp(t);
  const { owner, account } = await personas(app);
  // A sign-in that logged out: its access token must be refused everywhere.
  const web = await request(`${url}/api/auth/web/login`, { method: 'POST', origin, body: ACCOUNT });
  assert.equal(web.status, 200);
  const cookie = /__Secure-aiot_rt=[^;]+/.exec(web.headers.get('set-cookie')!)![0];
  assert.equal((await request(`${url}/api/auth/me`, { token: web.body.accessToken })).status, 200);
  assert.equal((await request(`${url}/api/auth/web/logout`, { method: 'POST', origin, cookie })).status, 200);

  const callers: { name: string; persona: Persona; token?: string; password: string }[] = [
    { name: 'anon', persona: 'anon', password: '' },
    { name: 'revoked', persona: 'revoked', token: web.body.accessToken, password: ACCOUNT.password },
    { name: 'garbage', persona: 'revoked', token: 'eyJhbGciOiJIUzI1NiJ9.e30.garbage', password: '' },
    { name: 'account', persona: 'account', token: account.accessToken, password: ACCOUNT.password },
    { name: 'owner', persona: 'owner', token: owner.accessToken, password: OWNER.password },
  ];
  const failures: string[] = [];
  for (const row of MATRIX.filter(r => !r.e2eOnly)) {
    const [method, routePath] = row.route.split(' ');
    const path = row.path ?? routePath.replace(':deviceId', 'desk').replace(':id', 'nobody');
    for (const caller of callers) {
      const expected = [row.expect[caller.persona] ?? (caller.persona === 'revoked' ? row.expect.anon :
        caller.persona === 'owner' ? row.expect.account : undefined)].flat();
      const ctx = { password: caller.password, deviceId: 'desk', persona: caller.name };
      let body = typeof row.body === 'function' ? row.body(ctx) : row.body;
      if (row.route.endsWith('/login')) body = { username: `matrix-nobody-${caller.name}`, password: 'wrong-password' };
      const response = await request(`${url}${path}`, { method, token: caller.token, origin, body });
      if (!expected.includes(response.status)) failures.push(`${row.route} as ${caller.name}: ${response.status}, expected ${expected.join('|')}`);
      if (response.status === 401 && !response.body?.code) failures.push(`${row.route} as ${caller.name}: 401 without code`);
    }
  }
  assert.deepEqual(failures, []);
});
