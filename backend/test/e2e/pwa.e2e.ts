import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import type { Server } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// PW on the real NestJS app: /sw.js and the page roots follow WEB_APP_ROOT across restarts
// (app → legacy → app), and the LAN and tunnel origins, reached through a fake proxy that adds
// X-Forwarded-Proto: https like cloudflared does, keep separate sessions.
const SERVER = pathToFileURL(resolve(__dirname, '..', '..', 'scripts', 'e2e-server.mjs')).href;
const LAN = { host: 'aiot.local:3443', origin: 'https://aiot.local:3443' };
const TUNNEL = { host: 'phong.example.org', origin: 'https://phong.example.org' };

/** A local reverse proxy that presents one public host to the backend. */
async function proxy(target: string, publicHost: string): Promise<{ url: string; server: Server }> {
  const backend = new URL(target);
  const server = createServer((req, res) => {
    const upstream = httpRequest({
      host: backend.hostname, port: backend.port, path: req.url, method: req.method,
      headers: { ...req.headers, host: publicHost, 'x-forwarded-proto': 'https', 'x-forwarded-for': '203.0.113.7' },
    }, reply => { res.writeHead(reply.statusCode ?? 502, reply.headers); reply.pipe(res); });
    upstream.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(upstream);
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address() as { port: number };
  return { url: `http://127.0.0.1:${address.port}`, server };
}

test('e2e PW: /sw.js and pages follow WEB_APP_ROOT (app → legacy → app); LAN and tunnel origins keep apart', { timeout: 240_000 }, async t => {
  const { startE2eServer } = await import(SERVER);
  const server = await startE2eServer({ webAppRoot: 'app' });
  t.after(() => server.stop());
  const { baseUrl, owner } = server;
  const text = async (path: string) => { const r = await fetch(`${baseUrl}${path}`, { redirect: 'manual' }); return { status: r.status, location: r.headers.get('location'), cache: r.headers.get('cache-control'), body: await r.text() }; };

  const expectApp = async () => {
    const sw = await text('/sw.js');
    assert.equal(sw.status, 200);
    assert.equal(sw.cache, 'no-cache');
    assert.match(sw.body, /aiot-app-[0-9a-f]{12}|aiot-app-none/);
    assert.ok(!sw.body.includes('aiot-shell-v1'));
    assert.ok(sw.body.includes(String.raw`const NEVER = /^\/api\//;`), 'never caches /api');
    assert.ok(!/__test\/|AIOT_E2E/.test(sw.body), 'no test hooks in a public file');
    for (const page of ['/dashboard', '/mobile']) {
      const answer = await text(page);
      assert.equal(answer.status, 302, page);
      assert.equal(answer.location, '/app/');
    }
  };
  await expectApp();
  const manifest = JSON.parse((await text('/manifest.webmanifest')).body);
  assert.equal(manifest.id, '/dashboard');
  assert.equal(manifest.start_url, '/dashboard');
  assert.equal(manifest.icons.length, 3);

  // Roll back: one restart with legacy serves the old pages and the old worker.
  await server.restart({ webAppRoot: 'legacy' });
  const dashboard = await text('/dashboard');
  assert.equal(dashboard.status, 200);
  assert.match(dashboard.body, /<html/i);
  assert.match((await text('/sw.js')).body, /aiot-shell-v1/);
  assert.equal((await text('/app/')).status, 200, 'the new app stays reachable at /app/');
  // And forward again.
  await server.restart({ webAppRoot: 'app' });
  await expectApp();

  // Two public origins through a proxy (like cloudflared): sessions are per host.
  const lan = await proxy(baseUrl, LAN.host);
  const tunnel = await proxy(baseUrl, TUNNEL.host);
  t.after(() => { lan.server.close(); tunnel.server.close(); });
  const call = async (via: { url: string }, origin: string, path: string, cookie?: string) => {
    const response = await fetch(`${via.url}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
      body: path.endsWith('login') ? JSON.stringify({ username: owner.username, password: owner.password }) : '{}',
    });
    const setCookie = response.headers.getSetCookie().find(c => c.startsWith('__Secure-aiot_rt=')) ?? '';
    return { status: response.status, setCookie, pair: setCookie.split(';')[0] };
  };
  const lanLogin = await call(lan, LAN.origin, '/api/auth/web/login');
  const tunnelLogin = await call(tunnel, TUNNEL.origin, '/api/auth/web/login');
  assert.equal(lanLogin.status, 200);
  assert.equal(tunnelLogin.status, 200);
  for (const cookie of [lanLogin.setCookie, tunnelLogin.setCookie]) {
    assert.ok(!/;\s*domain=/i.test(cookie), 'host-only cookie: the browser keeps it to the host that set it');
    assert.match(cookie, /;\s*Secure/i);
    assert.match(cookie, /;\s*HttpOnly/i);
    assert.match(cookie, /SameSite=Strict/i);
  }
  assert.notEqual(lanLogin.pair, tunnelLogin.pair, 'two sign-ins, two sessions');
  // A page of one origin cannot use the other host's cookie endpoints.
  assert.equal((await call(tunnel, LAN.origin, '/api/auth/web/refresh', lanLogin.pair)).status, 403);
  assert.equal((await call(lan, TUNNEL.origin, '/api/auth/web/refresh', tunnelLogin.pair)).status, 403);
  // Signing out on the tunnel ends only the tunnel session.
  assert.equal((await call(tunnel, TUNNEL.origin, '/api/auth/web/logout', tunnelLogin.pair)).status, 200);
  assert.equal((await call(tunnel, TUNNEL.origin, '/api/auth/web/refresh', tunnelLogin.pair)).status, 401);
  assert.equal((await call(lan, LAN.origin, '/api/auth/web/refresh', lanLogin.pair)).status, 200, 'LAN session untouched');
  // The worker and manifest are the same relative files on both origins (no host baked in).
  const swLan = await (await fetch(`${lan.url}/sw.js`)).text();
  const swTunnel = await (await fetch(`${tunnel.url}/sw.js`)).text();
  assert.equal(swLan, swTunnel);
  for (const host of [LAN.host, TUNNEL.host, '127.0.0.1']) assert.ok(!swLan.includes(host));
});
