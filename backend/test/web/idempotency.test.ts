import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { Body, Controller, Global, HttpCode, Module, Post, Req } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { AuthService } from '../../src/auth/auth.service';
import { WebCoreModule } from '../../src/web/web.module';
import { Idempotent, IdempotencyStore, IDEMPOTENCY_TTL_MS } from '../../src/web/db/idempotency';
import { WebClock } from '../../src/web/clock';
import { WebError } from '../../src/web/errors';
import { boot, call } from './helpers';

process.env.AUTH_DB_FILE = ':memory:';
delete process.env.DATABASE_URL;
delete process.env.OWNER_USERNAME;

const runs = { led: 0, slow: 0, bad: 0, crash: 0 };
let release: () => void = () => undefined;

/** Stand-in for the auth guard: the user id comes from a header. */
class FakeUserGuard { canActivate(context: any) { const req = context.switchToHttp().getRequest(); req.user = { id: String(req.headers['x-user'] || 'u1') }; return true; } }

@Controller()
class CommandsController {
  @Post('led') @Idempotent({ required: true })
  led(@Body() body: any) { runs.led++; return { enabled: body.enabled, run: runs.led }; }

  @Post('slow') @Idempotent()
  async slow() { runs.slow++; await new Promise<void>(resolve => { release = resolve; }); return { done: true }; }

  @Post('bad') @Idempotent() @HttpCode(200)
  bad() { runs.bad++; throw new WebError('DEVICE_BUSY', 'bận'); }

  @Post('crash') @Idempotent()
  crash() { runs.crash++; throw new Error('boom'); }

  @Post('legacy')
  legacy(@Req() req: any) { return { key: req.headers['idempotency-key'] ?? null }; }
}

@Global() @Module({ providers: [AuthService], exports: [AuthService] })
class AuthStub {}
@Module({ imports: [AuthStub, WebCoreModule], controllers: [CommandsController], providers: [{ provide: APP_GUARD, useClass: FakeUserGuard }] })
class TestModule {}

test('Idempotency-Key: same key runs once, in-flight gets 409, other body 400, errors < 500 kept, 5xx retried', async t => {
  const { app, url } = await boot(t, TestModule);
  const key = randomUUID();
  const post = (path: string, json: unknown, headers: Record<string, string> = {}) =>
    call(`${url}${path}`, { method: 'POST', json, headers });

  const first = await post('/led', { enabled: true }, { 'Idempotency-Key': key });
  const second = await post('/led', { enabled: true }, { 'Idempotency-Key': key });
  assert.equal(first.status, 201);
  assert.deepEqual(second.body, first.body);
  assert.equal(second.status, 201);
  assert.equal(second.headers.get('idempotent-replayed'), 'true');
  assert.equal(runs.led, 1, 'the command ran once');

  // Same key, other account or other route: independent.
  await post('/led', { enabled: true }, { 'Idempotency-Key': key, 'X-User': 'u2' });
  assert.equal(runs.led, 2);
  // Same key, other body: refused.
  const reused = await post('/led', { enabled: false }, { 'Idempotency-Key': key });
  assert.equal(reused.status, 400);
  assert.equal(reused.body.code, 'VALIDATION');
  // Required on new endpoints, malformed keys refused.
  assert.equal((await post('/led', { enabled: true })).body.code, 'VALIDATION');
  assert.equal((await post('/led', { enabled: true }, { 'Idempotency-Key': 'x' })).status, 400);
  assert.equal(runs.led, 2);

  // A request still running: the duplicate gets 409 REQUEST_IN_PROGRESS.
  const slowKey = randomUUID();
  const pending = post('/slow', {}, { 'Idempotency-Key': slowKey });
  while (runs.slow === 0) await new Promise(resolve => setTimeout(resolve, 5));
  const duplicate = await post('/slow', {}, { 'Idempotency-Key': slowKey });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.code, 'REQUEST_IN_PROGRESS');
  release();
  assert.equal((await pending).status, 201);
  assert.equal((await post('/slow', {}, { 'Idempotency-Key': slowKey })).headers.get('idempotent-replayed'), 'true');
  assert.equal(runs.slow, 1);

  // A 4xx outcome is replayed (same code), a 5xx frees the key.
  const badKey = randomUUID();
  const bad1 = await post('/bad', {}, { 'Idempotency-Key': badKey });
  const bad2 = await post('/bad', {}, { 'Idempotency-Key': badKey });
  assert.equal(bad1.status, 409);
  assert.deepEqual(bad2.body, bad1.body);
  assert.equal(bad2.body.code, 'DEVICE_BUSY');
  assert.equal(runs.bad, 1);
  const crashKey = randomUUID();
  assert.equal((await post('/crash', {}, { 'Idempotency-Key': crashKey })).status, 500);
  assert.equal((await post('/crash', {}, { 'Idempotency-Key': crashKey })).status, 500);
  assert.equal(runs.crash, 2);

  // Legacy endpoints do not need the header.
  assert.equal((await post('/legacy', {})).status, 201);

  // Kept 24 hours.
  const clock = app.get(WebClock);
  clock.advance(IDEMPOTENCY_TTL_MS + 60_000);
  await post('/led', { enabled: true }, { 'Idempotency-Key': key });
  assert.equal(runs.led, 3, 'expired key runs again');
});

test('a restart frees keys left running (their outcome is unknown)', async t => {
  const { app } = await boot(t, TestModule);
  const store = app.get(IdempotencyStore);
  const scope = { key: randomUUID(), userId: 'u1', route: 'POST /x', requestHash: 'h' };
  assert.equal((await store.begin(scope)).kind, 'new');
  const restarted = new IdempotencyStore((store as any).database, app.get(WebClock));
  await restarted.onModuleInit();
  assert.equal((await restarted.begin(scope)).kind, 'new');
});
