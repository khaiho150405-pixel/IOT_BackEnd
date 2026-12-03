import type { WebMigration } from '../registry';

/** web_schedules and web_schedule_runs (entities in web/schedules/entities.ts). */
export const migration: WebMigration = {
  id: '0050_schedules',
  async up(q) {
    await q.query(`CREATE TABLE "web_schedules" ("id" varchar(36) PRIMARY KEY NOT NULL, "deviceId" varchar(64) NOT NULL, "time" varchar(5) NOT NULL, "days" varchar(20) NOT NULL, "date" varchar(10), "action" varchar(16) NOT NULL, "enabled" boolean NOT NULL, "version" integer NOT NULL, "nextRunAt" datetime, "lastRunAt" datetime, "lastResult" varchar(16), "lastDetail" varchar(240), "createdBy" varchar(64), "createdAt" datetime NOT NULL, "updatedAt" datetime NOT NULL)`);
    await q.query(`CREATE INDEX "IDX_web_schedules_device" ON "web_schedules" ("deviceId")`);
    await q.query(`CREATE TABLE "web_schedule_runs" ("id" varchar(80) PRIMARY KEY NOT NULL, "scheduleId" varchar(36) NOT NULL, "deviceId" varchar(64) NOT NULL, "action" varchar(16) NOT NULL, "dueAt" datetime NOT NULL, "startedAt" datetime NOT NULL, "finishedAt" datetime, "result" varchar(16) NOT NULL, "detail" varchar(240))`);
    await q.query(`CREATE INDEX "IDX_web_schedule_runs_device_due" ON "web_schedule_runs" ("deviceId", "dueAt")`);
  },
};
