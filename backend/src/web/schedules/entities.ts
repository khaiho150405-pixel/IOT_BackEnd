import { EntitySchema } from 'typeorm';

export type ScheduleAction = 'led_on' | 'led_off';
export type RunResult = 'running' | 'ok' | 'failed' | 'missed' | 'unconfirmed';

/** A light schedule: local time in Asia/Ho_Chi_Minh, once (date) or on weekdays (days "1,3,5"). */
export interface ScheduleRow {
  id: string;
  deviceId: string;
  time: string;
  days: string;
  date: string | null;
  action: ScheduleAction;
  enabled: boolean;
  version: number;
  nextRunAt: Date | null;
  lastRunAt: Date | null;
  lastResult: RunResult | null;
  lastDetail: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * One firing of a schedule. The id is "<scheduleId>@<due ISO>": inserting it is the lock that
 * makes a firing run at most once, across ticks and restarts.
 */
export interface ScheduleRunRow {
  id: string;
  scheduleId: string;
  deviceId: string;
  action: ScheduleAction;
  dueAt: Date;
  startedAt: Date;
  finishedAt: Date | null;
  result: RunResult;
  detail: string | null;
}

export function entities(postgres: boolean) {
  const date = postgres ? 'timestamptz' : 'datetime';
  return [
    new EntitySchema<ScheduleRow>({
      name: 'WebSchedule', tableName: 'web_schedules',
      columns: {
        id: { type: String, length: 36, primary: true },
        deviceId: { type: String, length: 64 },
        time: { type: String, length: 5 },
        days: { type: String, length: 20 },
        date: { type: String, length: 10, nullable: true },
        action: { type: String, length: 16 },
        enabled: { type: Boolean },
        version: { type: Number },
        nextRunAt: { type: date, nullable: true },
        lastRunAt: { type: date, nullable: true },
        lastResult: { type: String, length: 16, nullable: true },
        lastDetail: { type: String, length: 240, nullable: true },
        createdBy: { type: String, length: 64, nullable: true },
        createdAt: { type: date },
        updatedAt: { type: date },
      },
      indices: [{ name: 'IDX_web_schedules_device', columns: ['deviceId'] }],
    }),
    new EntitySchema<ScheduleRunRow>({
      name: 'WebScheduleRun', tableName: 'web_schedule_runs',
      columns: {
        id: { type: String, length: 80, primary: true },
        scheduleId: { type: String, length: 36 },
        deviceId: { type: String, length: 64 },
        action: { type: String, length: 16 },
        dueAt: { type: date },
        startedAt: { type: date },
        finishedAt: { type: date, nullable: true },
        result: { type: String, length: 16 },
        detail: { type: String, length: 240, nullable: true },
      },
      indices: [{ name: 'IDX_web_schedule_runs_device_due', columns: ['deviceId', 'dueAt'] }],
    }),
  ];
}
