#!/usr/bin/env node
/**
 * Builds the web app only when needed: backend/public/app is missing or older than the frontend
 * sources (frontend/src, index.html, configs). With --backend, the same for backend/dist (what
 * Khoi-dong-AIoT.bat runs) against backend/src. With --install, `npm ci` (exact versions of package-lock.json,
 * never rewrites it) runs first in a folder that has no node_modules at all (fresh clone). Existing libraries are
 * never removed or reinstalled automatically (npm ci deletes node_modules first: without Internet the working
 * system would be lost); when package-lock.json is newer than them, a warning says to run npm install.
 * Used by Khoi-dong-AIoT.bat (--install --backend) and scripts/demo.mjs (frontend only).
 * Exit code 1 when a step fails (the .bat then keeps the previous build and says so).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', 'dist', '.cache', 'test-results', 'e2e-screenshots']);

/** Newest modification time (ms) of the files under these paths; 0 when none exists. */
export function newest(paths) {
  let latest = 0;
  const visit = path => {
    if (!existsSync(path)) return;
    const stat = statSync(path);
    if (!stat.isDirectory()) { latest = Math.max(latest, stat.mtimeMs); return; }
    for (const entry of readdirSync(path)) if (!SKIP.has(entry)) visit(join(path, entry));
  };
  paths.forEach(visit);
  return latest;
}

const mtime = path => existsSync(path) ? statSync(path).mtimeMs : 0;

export const PARTS = {
  frontend: {
    label: 'web app (frontend → backend/public/app)', dir: 'frontend',
    sources: ['src', 'public', 'index.html', 'vite.config.ts', 'tsconfig.json', 'package.json'].map(p => join(ROOT, 'frontend', p)),
    output: join(ROOT, 'backend', 'public', 'app', 'index.html'),
  },
  backend: {
    label: 'backend (backend/src → backend/dist)', dir: 'backend',
    sources: ['src', 'tsconfig.json', 'package.json'].map(p => join(ROOT, 'backend', p)),
    output: join(ROOT, 'backend', 'dist', 'src', 'main.js'),
  },
};

/** Why this part must be built, or null when its build is up to date. */
export function staleReason(part) {
  const built = mtime(part.output);
  if (!built) return 'chưa có bản build';
  return newest(part.sources) > built ? 'mã nguồn mới hơn bản build' : null;
}

function npm(dir, args) {
  // npm is a .cmd on Windows and needs a shell; the arguments are fixed strings from this file.
  const result = spawnSync(['npm', '--prefix', dir, ...args].join(' '), { cwd: ROOT, stdio: 'inherit', shell: true });
  return result.status === 0;
}

/** 'missing' (no node_modules folder), 'outdated' (package-lock.json changed since the last install) or null. */
function installState(dir) {
  if (!existsSync(join(ROOT, dir, 'node_modules'))) return 'missing';
  const marker = join(ROOT, dir, 'node_modules', '.package-lock.json');
  return existsSync(marker) && mtime(join(ROOT, dir, 'package-lock.json')) > mtime(marker) ? 'outdated' : null;
}

/** @param {{ parts?: ('frontend' | 'backend')[], install?: boolean, log?: (line: string) => void }} options */
export function buildIfStale({ parts = ['frontend'], install = false, log = console.log } = {}) {
  let ok = true;
  for (const name of parts) {
    const part = PARTS[name];
    const reason = staleReason(part);
    if (!reason) { log(`[build] ${part.label}: đã mới, không cần build.`); continue; }
    const libraries = installState(part.dir);
    if (libraries === 'missing' && !install) { log(`[build] Thiếu thư viện trong ${part.dir}/: chạy "npm install" trong thư mục ${part.dir} trước.`); ok = false; continue; }
    if (libraries === 'outdated') log(`[build] Cảnh báo: package-lock.json của ${part.dir}/ mới hơn thư viện đã cài. Nếu build hoặc backend lỗi, chạy: npm install --prefix ${part.dir}`);
    if (libraries === 'missing' && install) {
      log(`[build] Cài thư viện cho ${part.dir}/ (npm ci, theo package-lock.json)...`);
      if (!npm(part.dir, ['ci'])) { log(`[build] npm ci trong ${part.dir}/ lỗi.`); ok = false; continue; }
    }
    log(`[build] ${part.label}: ${reason}, đang build...`);
    if (!npm(part.dir, ['run', 'build'])) { log(`[build] Build ${part.dir} lỗi.`); ok = false; continue; }
    log(`[build] ${part.label}: xong.`);
  }
  return ok;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const parts = process.argv.includes('--backend') ? ['frontend', 'backend'] : ['frontend'];
  process.exitCode = buildIfStale({ parts, install: process.argv.includes('--install') }) ? 0 : 1;
}
