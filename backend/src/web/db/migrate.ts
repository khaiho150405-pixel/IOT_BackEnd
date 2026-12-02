import { copyFileSync, existsSync, statSync } from 'node:fs';
import type { DataSource } from 'typeorm';
import { webMigrations, WebMigration } from './registry';

export interface MigrationReport { applied: string[]; backup?: string }

function stamp(date: Date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

/**
 * Versioned schema for the SQLite file (synchronize is off for SQLite). Called by
 * AuthService.ready() right after the DataSource opens, before any other query.
 * When an existing database has pending migrations, the file is first copied to
 * `<file>.bak-<UTC time>`; a brand-new or in-memory database needs no copy.
 */
export async function runWebMigrations(db: DataSource, file?: string,
  migrations: WebMigration[] = webMigrations(), now = new Date()): Promise<MigrationReport> {
  const tables: { name: string }[] = await db.query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`);
  const hasLedger = tables.some(t => t.name === 'web_migrations');
  const done = new Set<string>(hasLedger ?
    (await db.query('SELECT "id" FROM "web_migrations"')).map((row: { id: string }) => row.id) : []);
  const pending = migrations.filter(m => !done.has(m.id));
  const known = new Set(migrations.map(m => m.id));
  const unknown = [...done].filter(id => !known.has(id));
  if (unknown.length) console.warn(`[DB] Database has migrations this code does not know: ${unknown.join(', ')} (newer version?)`);
  if (!pending.length) return { applied: [] };

  let backup: string | undefined;
  if (file && tables.length && existsSync(file) && statSync(file).size > 0) {
    backup = `${file}.bak-${stamp(now)}`;
    for (let n = 2; existsSync(backup); n++) backup = `${file}.bak-${stamp(now)}-${n}`;
    copyFileSync(file, backup);
    console.log(`[DB] Backup before upgrade: ${backup}`);
  }
  await db.query('CREATE TABLE IF NOT EXISTS "web_migrations" ("id" varchar(64) PRIMARY KEY NOT NULL, "appliedAt" datetime NOT NULL)');
  const applied: string[] = [];
  for (const migration of pending) {
    const q = db.createQueryRunner();
    await q.startTransaction();
    try {
      await migration.up(q);
      await q.query('INSERT INTO "web_migrations" ("id", "appliedAt") VALUES (?, ?)', [migration.id, new Date().toISOString()]);
      await q.commitTransaction();
      applied.push(migration.id);
    } catch (error) {
      await q.rollbackTransaction();
      throw new Error(`Migration ${migration.id} failed: ${(error as Error).message}` +
        (backup ? ` (the previous database is in ${backup})` : ''));
    } finally {
      await q.release();
    }
  }
  console.log(`[DB] Applied migrations: ${applied.join(', ')}`);
  return { applied, backup };
}
