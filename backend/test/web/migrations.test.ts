import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { AuthService } from '../../src/auth/auth.service';
import { authEntities } from '../../src/auth/entities';
import { webEntities, webMigrations } from '../../src/web/db/registry';
import { runWebMigrations } from '../../src/web/db/migrate';

// Database written by the code at HEAD acb9690 (fake accounts chu-thu / ban-thu, 3 sensor rows).
const FIXTURE = join(__dirname, '..', 'fixtures', 'aiot-acb9690.sqlite');
const env = { ...process.env };

function scratch(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'aiot-migrate-'));
  t.after(() => { process.env = { ...env }; rmSync(dir, { recursive: true, force: true }); });
  delete process.env.DATABASE_URL; delete process.env.OWNER_USERNAME; delete process.env.AUTH_JWT_SECRET;
  return dir;
}

async function open(file: string) {
  process.env.AUTH_DB_FILE = file;
  const auth = new AuthService();
  await auth.ready();
  return auth;
}

test('a database from HEAD acb9690 is backed up, upgraded and keeps every row', async t => {
  const dir = scratch(t);
  const file = join(dir, 'aiot.sqlite');
  copyFileSync(FIXTURE, file);
  const original = readFileSync(file);

  const auth = await open(file);
  const backups = readdirSync(dir).filter(name => name.startsWith('aiot.sqlite.bak-'));
  assert.equal(backups.length, 1, 'one backup before upgrading');
  assert.deepEqual(readFileSync(join(dir, backups[0])), original, 'backup is the file as it was');

  const { db } = await auth.storage();
  const applied = (await db.query('SELECT "id" FROM "web_migrations" ORDER BY "id"')).map((r: any) => r.id);
  assert.deepEqual(applied, webMigrations().map(m => m.id));
  assert.ok(applied.includes('0001_baseline') && applied.includes('0002_idempotency'));

  // Accounts still work, sessions and data are intact.
  const tokens = await auth.login('chu-thu', 'mat-khau-gia-123');
  assert.equal((await auth.authenticate(tokens.accessToken))?.role, 'owner');
  await auth.login('ban-thu', 'mat-khau-gia-456');
  const devices = await auth.listDevices();
  assert.equal(devices.length, 1);
  assert.equal(devices[0].name, 'Bàn học');
  assert.equal((await auth.listRooms())[0].name, 'Phòng thử');
  const readings = await db.query('SELECT "temperature", "samples" FROM "aiot_sensor_readings" ORDER BY "at"');
  assert.deepEqual(readings.map((r: any) => [r.temperature, r.samples]), [[28, 30], [29, 30], [30, 30]]);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM "aiot_audit_logs"'))[0].n, 1);
  await auth.onModuleDestroy();

  // Opening again: nothing pending, no second backup, data saved to disk.
  const again = await open(file);
  assert.equal(readdirSync(dir).filter(name => name.startsWith('aiot.sqlite.bak-')).length, 1);
  assert.ok(await again.login('chu-thu', 'mat-khau-gia-123'));
  await again.onModuleDestroy();
});

test('a new database gets the full schema without a backup; in-memory works too', async t => {
  const dir = scratch(t);
  const file = join(dir, 'aiot.sqlite');
  const auth = await open(file);
  await auth.setup({ username: 'chu-moi', password: 'mat-khau-moi-123' });
  assert.ok(existsSync(file));
  assert.equal(readdirSync(dir).some(name => name.includes('.bak-')), false);
  await auth.onModuleDestroy();

  const memory = await open(':memory:');
  const { db } = await memory.storage();
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM "web_migrations"'))[0].n, webMigrations().length);
  await memory.onModuleDestroy();
});

test('migrations create exactly the schema of the registered entities (no drift for synchronize)', async () => {
  const db = new DataSource({ type: 'sqljs', entities: [...authEntities(false), ...webEntities(false)], synchronize: false });
  await db.initialize();
  try {
    await runWebMigrations(db);
    const pending = await db.driver.createSchemaBuilder().log();
    assert.deepEqual(pending.upQueries.map(q => q.query), [], 'TypeORM would change nothing');
  } finally { await db.destroy(); }
});

test('PostgreSQL path: web entities build valid metadata for synchronize (schema only, no server)', async () => {
  const db = new DataSource({ type: 'postgres', url: 'postgres://user:pass@127.0.0.1:1/none',
    entities: [...authEntities(true), ...webEntities(true)], synchronize: true });
  await (db as any).buildMetadatas();
  const tables = db.entityMetadatas.map(m => m.tableName);
  assert.ok(tables.includes('web_idempotency') && tables.includes('aiot_users'));
  const column = db.getMetadata('WebIdempotency').findColumnWithPropertyName('createdAt')!;
  assert.equal(column.type, 'timestamptz');
});

test('a failing migration rolls back, leaves the backup and is not recorded', async t => {
  const dir = scratch(t);
  const file = join(dir, 'aiot.sqlite');
  copyFileSync(FIXTURE, file);
  const db = new DataSource({ type: 'sqljs', location: file, autoSave: true, entities: authEntities(false), synchronize: false });
  await db.initialize();
  try {
    const broken = { id: '9999_broken', async up(q: any) { await q.query('CREATE TABLE "web_tmp" ("id" integer)'); await q.query('NOT SQL'); } };
    await assert.rejects(runWebMigrations(db, file, [...webMigrations(), broken]), /9999_broken failed.*bak-/);
    const ids = (await db.query('SELECT "id" FROM "web_migrations"')).map((r: any) => r.id);
    assert.equal(ids.includes('9999_broken'), false);
    assert.equal((await db.query(`SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'web_tmp'`))[0].n, 0);
  } finally { await db.destroy(); }
});
