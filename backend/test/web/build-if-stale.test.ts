import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SCRIPT = pathToFileURL(resolve(__dirname, '..', '..', '..', 'scripts', 'build-if-stale.mjs')).href;

test('build-if-stale (Khoi-dong-AIoT.bat, npm run demo): builds when the build is missing or older than any source', async t => {
  const { staleReason } = await import(SCRIPT);
  const dir = mkdtempSync(join(tmpdir(), 'aiot-stale-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'src', 'deep'), { recursive: true });
  mkdirSync(join(dir, 'src', 'node_modules'));
  const at = (path: string, seconds: number) => { writeFileSync(path, 'x'); utimesSync(path, seconds, seconds); };
  at(join(dir, 'src', 'deep', 'a.ts'), 1000);
  at(join(dir, 'src', 'node_modules', 'ignored.js'), 9000);
  const part = { sources: [join(dir, 'src'), join(dir, 'missing.json')], output: join(dir, 'out', 'index.html') };
  assert.equal(staleReason(part), 'chưa có bản build');
  mkdirSync(join(dir, 'out'));
  at(part.output, 2000);
  assert.equal(staleReason(part), null, 'node_modules is not a source');
  at(join(dir, 'src', 'deep', 'b.ts'), 3000);
  assert.equal(staleReason(part), 'mã nguồn mới hơn bản build');
});
