import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { AppShellController } from '../../src/web/app-shell/app-shell.controller';
import { APP_CSP, webAppRoot } from '../../src/web/app-shell/app-shell';
import { webModules, FEATURE_MODULES } from '../../src/web/index';
import { WebTestingModule } from '../../src/web/web.module';
import { boot, call } from './helpers';

@Module({ controllers: [AppShellController] })
class ShellModule {}

test('/app/: index.html no-cache with a strict CSP, hashed assets cached a year, client routes fall back', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'aiot-public-'));
  const previous = process.env.AIOT_PUBLIC_DIR;
  process.env.AIOT_PUBLIC_DIR = dir;
  t.after(() => { process.env.AIOT_PUBLIC_DIR = previous; if (previous === undefined) delete process.env.AIOT_PUBLIC_DIR; rmSync(dir, { recursive: true, force: true }); });
  const { url } = await boot(t, ShellModule);

  const missing = await call(`${url}/app/`);
  assert.equal(missing.status, 503, 'not built yet');
  assert.match(missing.body, /npm run build/);

  mkdirSync(join(dir, 'app', 'assets'), { recursive: true });
  writeFileSync(join(dir, 'app', 'index.html'), '<!doctype html><title>AIoT</title><script type="module" src="/app/assets/index-AbCd1234.js"></script>');
  writeFileSync(join(dir, 'app', 'assets', 'index-AbCd1234.js'), 'console.log(1)');
  writeFileSync(join(dir, 'app', 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  writeFileSync(join(dir, 'secret.txt'), 'outside the app folder');

  const index = await call(`${url}/app/`);
  assert.equal(index.status, 200);
  assert.match(index.headers.get('content-type')!, /text\/html/);
  assert.equal(index.headers.get('cache-control'), 'no-cache');
  assert.equal(index.headers.get('content-security-policy'), APP_CSP);
  assert.match(APP_CSP, /script-src 'self';/);
  assert.doesNotMatch(APP_CSP, /script-src[^;]*unsafe-inline/);
  assert.equal(index.headers.get('x-content-type-options'), 'nosniff');

  const asset = await call(`${url}/app/assets/index-AbCd1234.js`);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('content-type')!, /javascript/);
  assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal((await call(`${url}/app/favicon.svg`)).headers.get('cache-control'), 'no-cache');

  for (const route of ['/app/lich', '/app/lich-su/123', '/app/index.html']) {
    const page = await call(`${url}${route}`);
    assert.equal(page.status, 200, route);
    assert.match(page.body, /<title>AIoT/, route);
    assert.equal(page.headers.get('cache-control'), 'no-cache', route);
  }
  assert.equal((await call(`${url}/app/assets/missing-123.js`)).status, 404, 'never HTML for a missing script');
  assert.equal((await call(`${url}/app/..%2fsecret.txt`)).status, 404);
  assert.equal((await call(`${url}/app/%2e%2e/secret.txt`)).status, 404);
  const bare = await fetch(`${url}/app`, { redirect: 'manual' });
  assert.equal(bare.status, 301);
  assert.equal(bare.headers.get('location'), '/app/');
});

test('WEB_APP_ROOT accepts app (default) or legacy; the e2e clock module exists only with AIOT_E2E=1', () => {
  assert.equal(webAppRoot(undefined), 'app');
  assert.equal(webAppRoot(''), 'app');
  assert.equal(webAppRoot('legacy'), 'legacy');
  assert.equal(webAppRoot(' APP '), 'app');
  assert.throws(() => webAppRoot('new'), /legacy or app/);
  assert.equal(webModules({}).includes(WebTestingModule), false);
  assert.equal(webModules({ AIOT_E2E: '1' }).includes(WebTestingModule), true);
  assert.equal(FEATURE_MODULES.length, 13, 'stub module for every feature package, plus DemoModule (npm run demo) and LogsModule (LG)');
});
