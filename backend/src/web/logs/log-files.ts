import { closeSync, fstatSync, lstatSync, openSync, readSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { WebError } from '../errors';

/**
 * Log files the Nhật ký screen may read: only plain files directly inside the configured folder
 * (AIOT_LOG_DIR, default backend/logs; demo mode: .demo/logs). A name is a bare file name
 * (letters, digits, dot, dash, underscore; .log or .txt); "..", slashes, drive letters, symlinks
 * and anything whose real path leaves the folder are refused with 404, like a missing file.
 * Only the last TAIL_BYTES of a file are read.
 */
export const LOG_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.(log|txt)$/;
export const TAIL_BYTES = 2 * 1024 * 1024;
export const MAX_FILES = 50;

export interface LogFileInfo { name: string; size: number; modifiedAt: string }

/** The configured folder; in demo mode the demo's own folder, never the real backend/logs. */
export function logDir(env: NodeJS.ProcessEnv = process.env, demoDataDir?: string): string {
  if (demoDataDir) return resolve(dirname(demoDataDir), 'logs');
  return resolve(env.AIOT_LOG_DIR?.trim() || join(process.cwd(), 'logs'));
}

const notFound = (): never => { throw new WebError('NOT_FOUND', 'Không có tệp log này.'); };

/** Absolute path of `name` inside `dir`, or 404. Never follows a link out of the folder. */
export function resolveLogFile(dir: string, name: unknown): string {
  if (typeof name !== 'string' || !LOG_FILE_NAME.test(name) || name.includes('..')) return notFound();
  const root = resolve(dir);
  const file = resolve(root, name);
  const rel = relative(root, file);
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || rel.includes('/') || rel.includes('\\')) return notFound();
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) return notFound();
    const real = realpathSync(file), realRoot = realpathSync(root);
    if (dirname(real) !== realRoot) return notFound();
    return real;
  } catch (error) {
    if (error instanceof WebError) throw error;
    return notFound();
  }
}

/** Newest first; missing folder = no files. */
export function listLogFiles(dir: string): LogFileInfo[] {
  let names: string[];
  try { names = readdirSync(dir); } catch { return []; }
  const files: LogFileInfo[] = [];
  for (const name of names) {
    if (!LOG_FILE_NAME.test(name)) continue;
    try {
      const stat = lstatSync(join(dir, name));
      if (stat.isFile() && !stat.isSymbolicLink()) files.push({ name, size: stat.size, modifiedAt: stat.mtime.toISOString() });
    } catch { /* removed meanwhile */ }
  }
  return files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || a.name.localeCompare(b.name)).slice(0, MAX_FILES);
}

/** Lines of the last `maxBytes` of the file (the first, possibly cut, line dropped when the file is longer). */
export function readTailLines(file: string, maxBytes = TAIL_BYTES): { lines: string[]; truncated: boolean; modifiedAt: Date } {
  const fd = openSync(file, 'r');
  try {
    const stat = fstatSync(fd);
    const length = Math.min(stat.size, maxBytes);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, stat.size - length);
    let lines = buffer.toString('utf8').split(/\r?\n/);
    const truncated = stat.size > length;
    if (truncated) lines = lines.slice(1);
    return { lines: lines.filter(line => line.trim()), truncated, modifiedAt: stat.mtime };
  } finally {
    closeSync(fd);
  }
}
