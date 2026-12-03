import { Inject, Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { AiotService } from '../../aiot/aiot.service';
import { DatabaseService } from '../db/database.service';
import { isDemoMode } from './demo-mode';
import { DEMO_DEVICE, demoAlerts, demoConversations, demoRule, demoSchedules, demoSensorHistory } from './seed';

const HOUR = 3_600_000;

/**
 * Demo mode only (demo-mode.ts): fills an empty demo database with seed.ts at start-up (7 days of
 * sensor history, 15 conversation turns, 2 light schedules, 1 rule, closed alerts) and, on every
 * start, sets two countdown timers when the board has none. Later starts keep what is there.
 */
@Injectable()
export class DemoSeeder implements OnApplicationBootstrap {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(AiotService) private readonly ai: AiotService,
  ) {}

  async onApplicationBootstrap() {
    if (!isDemoMode(await this.database.dataDir())) return;
    try {
      await this.seed(Date.now());
      this.timers(Date.now());
    } catch (error) {
      console.warn(`[Demo] Sample data not written: ${(error as Error).message}`);
    }
  }

  async seed(now: number) {
    const db = await this.database.dataSource();
    const deviceId = DEMO_DEVICE.id;
    const [chats, readings] = await Promise.all([
      db.getRepository('ChatLog').count({ where: { deviceId } }),
      db.getRepository('SensorReading').count({ where: { deviceId } }),
    ]);
    if (chats || readings) return false;
    const owner = await db.getRepository<{ username: string }>('User').findOne({ where: {}, order: { createdAt: 'ASC' } as never });
    const createdBy = owner?.username ?? 'demo';
    await db.transaction(async manager => {
      const devices = manager.getRepository('Device');
      if (!await devices.findOneBy({ id: deviceId }))
        await devices.insert({ id: deviceId, name: DEMO_DEVICE.name, roomId: null, createdAt: new Date(now - 7 * 24 * HOUR), lastSeenAt: null });
      const history = demoSensorHistory(now);
      for (let i = 0; i < history.length; i += 250) await manager.getRepository('SensorReading').insert(history.slice(i, i + 250));
      await manager.getRepository('ChatLog').insert(demoConversations(now));
      const { schedules, runs } = demoSchedules(now, deviceId, createdBy);
      await manager.getRepository('WebSchedule').insert(schedules);
      if (runs.length) await manager.getRepository('WebScheduleRun').insert(runs);
      const rule = demoRule(now, deviceId, createdBy);
      await manager.getRepository('WebRule').insert(rule.rule);
      await manager.getRepository('WebRuleRun').insert(rule.runs);
      await manager.getRepository('WebAlertEvent').insert(demoAlerts(now));
      console.log(`[Demo] Sample data written: ${history.length} sensor rows, 15 conversations, 2 schedules, 1 rule, 4 alerts.`);
    });
    return true;
  }

  /** Countdown timers end within 24 hours, so they are set again whenever none is left. */
  timers(now: number) {
    if (this.ai.timers.list(DEMO_DEVICE.id).length) return;
    this.ai.timers.add({ deviceId: DEMO_DEVICE.id, kind: 'timer', label: 'Nhắc tắt điều hòa', dueAt: now + 2 * HOUR, durationMs: 2 * HOUR });
    this.ai.timers.add({ deviceId: DEMO_DEVICE.id, kind: 'timer', label: 'Học bài 45 phút', dueAt: now + 45 * 60_000, durationMs: 45 * 60_000 });
  }
}
