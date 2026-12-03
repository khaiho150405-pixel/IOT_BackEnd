import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { EntitySchema, QueryRunner } from 'typeorm';

/**
 * Packages register entities and migrations by adding files, never by editing a shared list:
 * - `src/web/<feature>/entities.ts` exports `entities(postgres: boolean): EntitySchema[]`;
 * - `src/web/db/migrations/NNNN_name.ts` exports `migration: WebMigration` with `id: 'NNNN_name'`.
 * Works from the TypeScript sources (tsx) and from the compiled dist (.js).
 */
export interface WebMigration {
  /** Same as the file name without extension, e.g. '0002_idempotency'. */
  id: string;
  /** SQLite only. Runs inside a transaction together with its row in web_migrations. */
  up(q: QueryRunner): Promise<void>;
}

const WEB_DIR = join(__dirname, '..');
const MIGRATION_FILE = /^(\d{4}_[a-z0-9_]+)\.(ts|js)$/;

function load(file: string): any {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require(file);
}

function sourceFile(dir: string, stem: string): string | undefined {
  for (const ext of ['.ts', '.js']) if (existsSync(join(dir, stem + ext))) return join(dir, stem + ext);
  return undefined;
}

export function webEntities(postgres: boolean): EntitySchema<any>[] {
  const found: EntitySchema<any>[] = [];
  for (const entry of readdirSync(WEB_DIR, { withFileTypes: true }).filter(e => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = sourceFile(join(WEB_DIR, entry.name), 'entities');
    if (!file) continue;
    const factory = load(file).entities;
    if (typeof factory !== 'function') throw new Error(`${file} must export entities(postgres)`);
    found.push(...factory(postgres));
  }
  return found;
}

export function webMigrations(): WebMigration[] {
  const dir = join(__dirname, 'migrations');
  const seen = new Set<string>();
  const list: WebMigration[] = [];
  for (const name of readdirSync(dir).sort()) {
    const match = MIGRATION_FILE.exec(name);
    if (!match || name.endsWith('.d.ts') || seen.has(match[1])) continue;
    seen.add(match[1]);
    const migration: WebMigration | undefined = load(join(dir, name)).migration;
    if (!migration || migration.id !== match[1] || typeof migration.up !== 'function')
      throw new Error(`${name} must export migration with id '${match[1]}'`);
    list.push(migration);
  }
  return list;
}
