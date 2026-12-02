import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { atomicSaver } from '../../src/web/db/atomic-save';
import { AuthService } from '../../src/auth/auth.service';

function scratch(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'aiot-atomic-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('saves run one at a time, the newest export wins, every caller waits for data at least as new', async t => {
  const file = join(scratch(t), 'db.sqlite');
  const save = atomicSaver(file);
  const settled: number[] = [];
  await Promise.all([1, 2, 3].map(n => save(new Uint8Array(1000).fill(n)).then(() => {
    settled.push(n);
    assert.ok(readFileSync(file)[0]! >= n, `save ${n} settled before its data was on disk`);
  })));
  assert.deepEqual(settled, [1, 2, 3]);
  assert.deepEqual([...new Set(readFileSync(file))], [3]);
  assert.equal(existsSync(`${file}.saving`), false, 'no temporary file left');
  // A failed save does not block the next one.
  const blocked = atomicSaver(join(file, 'not-a-folder', 'db.sqlite'));
  await assert.rejects(blocked(new Uint8Array(1)));
  await save(new Uint8Array(10).fill(4));
  assert.equal(readFileSync(file).length, 10);
  // flush() (AuthService.onModuleDestroy) waits for a save nobody awaited.
  void save(new Uint8Array(20).fill(5));
  await save.flush();
  assert.deepEqual([...new Set(readFileSync(file))], [5]);
});

test('killed in the middle of saving: the file always holds one whole database (old or new)', { timeout: 120_000 }, async t => {
  const dir = scratch(t);
  const file = join(dir, 'db.sqlite');
  for (let round = 0; round < 8; round++) {
    const child = spawn(process.execPath, ['--import', 'tsx', join(__dirname, '..', 'support', 'atomic-save-writer.ts'), file],
      { cwd: join(__dirname, '..', '..'), stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
    await new Promise<void>((ready, fail) => {
      child.stdout.on('data', chunk => { if (String(chunk).includes('READY')) ready(); });
      child.once('exit', code => fail(new Error(`writer exited early (${code})`)));
    });
    await new Promise(resolve => setTimeout(resolve, 30 + Math.random() * 300));
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill();
    await exited;
    const bytes = readFileSync(file);
    assert.equal(bytes.length, 2 * 1024 * 1024, `round ${round}: cut-off file`);
    assert.equal(new Set(bytes).size, 1, `round ${round}: mixed file`);
  }
});

test('AuthService saves its SQLite file through the atomic saver', async t => {
  const dir = scratch(t);
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  delete process.env.DATABASE_URL; delete process.env.OWNER_USERNAME; delete process.env.AUTH_JWT_SECRET;
  process.env.AUTH_DB_FILE = join(dir, 'aiot.sqlite');
  const auth = new AuthService();
  await auth.ready();
  const { db } = await auth.storage();
  assert.equal(typeof (db.options as { autoSaveCallback?: unknown }).autoSaveCallback, 'function');
  await db.query('CREATE TABLE "probe" ("n" integer)');
  await db.query('INSERT INTO "probe" VALUES (7)');
  await auth.onModuleDestroy();
  assert.equal(existsSync(join(dir, 'aiot.sqlite.saving')), false);
  const again = new AuthService();
  await again.ready();
  assert.deepEqual(await (await again.storage()).db.query('SELECT "n" FROM "probe"'), [{ n: 7 }]);
  await again.onModuleDestroy();
});
