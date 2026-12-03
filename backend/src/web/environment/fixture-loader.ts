import { Inject, Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { environmentFixture, FIXTURE_DEVICE } from './fixture';

/**
 * e2e only (AIOT_E2E=1): with AIOT_E2E_ENV_FIXTURE=1 the known history of fixture.ts is written
 * for the device "Phòng mẫu (dữ liệu thử)" at start-up; without it that device and its rows are
 * removed, so other e2e specs never see it. Does nothing in a normal run.
 */
@Injectable()
export class EnvironmentFixtureLoader implements OnApplicationBootstrap {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async onApplicationBootstrap() {
    if (process.env.AIOT_E2E !== '1') return;
    const db = await this.database.dataSource();
    await db.getRepository('SensorReading').delete({ deviceId: FIXTURE_DEVICE.id });
    await db.getRepository('Device').delete({ id: FIXTURE_DEVICE.id });
    if (process.env.AIOT_E2E_ENV_FIXTURE !== '1') return;
    const now = new Date();
    await db.getRepository('Device').insert({ id: FIXTURE_DEVICE.id, name: FIXTURE_DEVICE.name, roomId: null, createdAt: now, lastSeenAt: null });
    const rows = environmentFixture(now.getTime());
    for (let i = 0; i < rows.length; i += 250) await db.getRepository('SensorReading').insert(rows.slice(i, i + 250));
    console.log(`[E2E] Environment fixture: ${rows.length} rows for ${FIXTURE_DEVICE.id}`);
  }
}
