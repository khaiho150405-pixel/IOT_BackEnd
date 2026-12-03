import test from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { AuthService } from '../../src/auth/auth.service';
import type { AiotGateway } from '../../src/aiot/aiot.gateway';
import { DatabaseService } from '../../src/web/db/database.service';
import { DeviceControlService } from '../../src/web/device-control/device-control.service';
import { ledAckView, recordLedAck, restoreLedAcks } from '../../src/web/device-control/ack-times';

// LG2: "Lần đổi gần nhất" (ledAckAt) is stored per device and read back when the backend starts.

const env = { ...process.env };

async function boot(t: test.TestContext) {
  t.after(() => { process.env = { ...env }; });
  delete process.env.DATABASE_URL;
  process.env.AUTH_DB_FILE = ':memory:';
  const auth = new AuthService();
  await auth.ready();
  const database = new DatabaseService(auth);
  let ledAck: (deviceId: string, enabled: boolean, at: number) => void = () => {};
  const gateway = {
    diagnostics: { restore() {}, onSample() {} },
    onLedAck(listener: typeof ledAck) { ledAck = listener; },
  } as unknown as AiotGateway;
  const control = new DeviceControlService(gateway, auth, database);
  t.after(() => auth.onModuleDestroy());
  return { db: await database.dataSource(), control, ack: (id: string, on: boolean, at: number) => ledAck(id, on, at) };
}

const rowsOf = async (db: Awaited<ReturnType<typeof boot>>['db']) =>
  (await db.getRepository('WebLedAck').find({ order: { deviceId: 'ASC' } }) as Array<{ deviceId: string; ackAt: Date | string; enabled: boolean }>)
    .map(row => [row.deviceId, new Date(row.ackAt).toISOString(), !!row.enabled]);

test('restore: stored times come back; a newer time already in memory wins; bad times are skipped', () => {
  restoreLedAcks([{ deviceId: 'ack-restore-1', at: Date.UTC(2026, 11, 3, 8) }, { deviceId: 'ack-restore-2', at: Number.NaN }]);
  assert.equal(ledAckView('ack-restore-1').ledAckAt, '2026-12-03T08:00:00.000Z');
  assert.equal(ledAckView('ack-restore-2').ledAckAt, null);
  recordLedAck('ack-restore-1', Date.UTC(2026, 11, 3, 9));
  restoreLedAcks([{ deviceId: 'ack-restore-1', at: Date.UTC(2026, 11, 3, 8) }]);
  assert.equal(ledAckView('ack-restore-1').ledAckAt, '2026-12-03T09:00:00.000Z');
  assert.equal(ledAckView('never-changed').ledAckAt, null);
});

test('every LED ACK from the gateway (button, schedule, rule, voice, typed text) is stamped and upserted, one row per device', async t => {
  const { db, control, ack } = await boot(t);
  // Stored by an earlier run of the backend: read when the service starts.
  await db.getRepository('WebLedAck').insert({ deviceId: 'ack-stored', ackAt: new Date(Date.UTC(2026, 11, 2, 21, 30)), enabled: true });
  await control.onApplicationBootstrap();
  assert.equal(ledAckView('ack-stored').ledAckAt, '2026-12-02T21:30:00.000Z');

  ack('ack-dev-1', true, Date.UTC(2026, 11, 3, 8, 0, 0));
  ack('ack-dev-1', false, Date.UTC(2026, 11, 3, 8, 5, 0));
  ack('ack-dev-2', true, Date.UTC(2026, 11, 3, 8, 6, 0));
  assert.equal(ledAckView('ack-dev-1').ledAckAt, '2026-12-03T08:05:00.000Z', 'in memory at once');
  await (control as unknown as { ledWrites: Promise<void> }).ledWrites;
  assert.deepEqual(await rowsOf(db), [
    ['ack-dev-1', '2026-12-03T08:05:00.000Z', false],
    ['ack-dev-2', '2026-12-03T08:06:00.000Z', true],
    ['ack-stored', '2026-12-02T21:30:00.000Z', true],
  ]);
});
