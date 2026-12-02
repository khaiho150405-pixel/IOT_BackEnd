#!/usr/bin/env node
/**
 * npm run check — every gate in order (docs/web/PLAN.md 3.5), stopping at the first failure:
 *   1 lint · 2 typecheck · 3 unit backend · 4 unit frontend · 5 build · 6 check:public · 7 e2e
 * Frontend steps run the scripts of frontend/package.json (lint, typecheck, test, build, e2e)
 * once that folder exists. Frontend e2e runs the 390 px project only; --all-sizes runs 360/390/1440.
 *
 * Options: --skip-e2e · --only=lint,typecheck,... · --keep-going · --all-sizes
 * AIOT_E2E_LOCK=<folder>: e2e steps first take this lock (mkdir is atomic) so only one worker on
 * the machine runs a backend/browser at a time; a lock older than 25 min whose owner is gone is removed.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const only = args.find(a => a.startsWith('--only='))?.slice('--only='.length).split(',');
const keepGoing = args.includes('--keep-going');
const skipE2e = args.includes('--skip-e2e');
const allSizes = args.includes('--all-sizes');

// No step may load backend/.env: tests that start src/main.ts get an empty dotenv file instead.
const emptyEnv = join(tmpdir(), 'aiot-check-empty.env');
writeFileSync(emptyEnv, '');
const env = { ...process.env, DOTENV_CONFIG_PATH: emptyEnv };

function scripts(dir) {
  const file = join(ROOT, dir, 'package.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).scripts ?? {} : null;
}
const backend = scripts('backend');
const frontend = scripts('frontend');
const frontendHas = name => !!frontend?.[name];
const npm = (dir, script, extra = []) => ({ cmd: 'npm', args: ['--prefix', dir, 'run', script, ...(extra.length ? ['--', ...extra] : [])] });

const steps = [
  { id: 'lint', name: 'lint backend', run: npm('backend', 'lint') },
  { id: 'lint', name: 'lint frontend', run: npm('frontend', 'lint'), when: () => frontendHas('lint') },
  { id: 'typecheck', name: 'typecheck backend', run: npm('backend', 'typecheck') },
  { id: 'typecheck', name: 'typecheck frontend', run: npm('frontend', 'typecheck'), when: () => frontendHas('typecheck') },
  { id: 'unit', name: 'unit backend', run: npm('backend', 'test') },
  { id: 'unit', name: 'unit frontend', run: npm('frontend', 'test'), when: () => frontendHas('test') },
  { id: 'build', name: 'build frontend', run: npm('frontend', 'build'), when: () => frontendHas('build') },
  { id: 'build', name: 'build backend', run: npm('backend', 'build') },
  { id: 'public', name: 'check:public', run: { cmd: process.execPath, args: [join(ROOT, 'scripts', 'check-public.mjs')] } },
  { id: 'e2e', name: 'e2e backend', run: npm('backend', 'test:e2e'), lock: true, when: () => !!backend?.['test:e2e'] },
  { id: 'e2e', name: `e2e frontend (${allSizes ? '360/390/1440' : '390'})`, run: npm('frontend', 'e2e', allSizes ? [] : ['--project=390']),
    lock: true, when: () => frontendHas('e2e') },
];

const LOCK = process.env.AIOT_E2E_LOCK;
let lockHeld = false;
function sleepSync(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
function acquireLock() {
  if (!LOCK || lockHeld) return;
  for (let waited = 0; ; waited += 10) {
    try {
      mkdirSync(LOCK);
      writeFileSync(join(LOCK, 'owner.txt'), `check-all pid ${process.pid} ${ROOT} ${new Date().toISOString()}\n`);
      lockHeld = true;
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const age = Date.now() - statSync(LOCK).mtimeMs;
      const owner = existsSync(join(LOCK, 'owner.txt')) ? readFileSync(join(LOCK, 'owner.txt'), 'utf8').trim() : '?';
      const pid = Number(/check-all pid (\d+)/.exec(owner)?.[1]);
      let gone = false;
      if (pid) { try { process.kill(pid, 0); } catch { gone = true; } }
      if (age > 25 * 60_000 && (gone || !pid)) { console.log(`[check] removing stale e2e lock (${owner})`); rmSync(LOCK, { recursive: true, force: true }); continue; }
      if (waited % 60 === 0) console.log(`[check] e2e lock held by: ${owner}; waiting...`);
      sleepSync(10_000);
    }
  }
}
function releaseLock() {
  if (lockHeld) { rmSync(LOCK, { recursive: true, force: true }); lockHeld = false; }
}
process.on('exit', releaseLock);
process.on('SIGINT', () => { releaseLock(); process.exit(130); });

const results = [];
for (const step of steps) {
  if (only && !only.includes(step.id)) continue;
  if (skipE2e && step.id === 'e2e') continue;
  if (step.when && !step.when()) { results.push({ name: step.name, status: 'bỏ qua', ms: 0 }); continue; }
  if (step.lock) acquireLock();
  console.log(`\n=== ${step.name} ===`);
  const started = Date.now();
  // npm is a .cmd on Windows and needs a shell; its arguments are fixed strings from this file.
  const result = step.run.cmd === 'npm' ?
    spawnSync(['npm', ...step.run.args].join(' '), { cwd: ROOT, env, stdio: 'inherit', shell: true }) :
    spawnSync(step.run.cmd, step.run.args, { cwd: ROOT, env, stdio: 'inherit' });
  if (step.lock) releaseLock();
  const ok = result.status === 0;
  results.push({ name: step.name, status: ok ? 'xanh' : 'ĐỎ', ms: Date.now() - started });
  if (!ok && !keepGoing) break;
}

console.log('\n=== npm run check ===');
for (const r of results) console.log(`${r.status.padEnd(7)} ${r.name.padEnd(30)} ${(r.ms / 1000).toFixed(1)} s`);
const failed = results.some(r => r.status === 'ĐỎ');
console.log(failed ? 'KẾT QUẢ: ĐỎ' : 'KẾT QUẢ: XANH');
process.exitCode = failed ? 1 : 0;
