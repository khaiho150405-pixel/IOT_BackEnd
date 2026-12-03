import type { WebMigration } from '../registry';

/** LG: web_device_events, ESP32 connection history of the Nhật ký screen (entities in web/logs/entities.ts). */
export const migration: WebMigration = {
  id: '0100_device_events',
  async up(q) {
    await q.query(`CREATE TABLE "web_device_events" ("id" varchar(36) PRIMARY KEY NOT NULL, "deviceId" varchar(64) NOT NULL, "at" datetime NOT NULL, "kind" varchar(24) NOT NULL, "level" varchar(8) NOT NULL, "detail" varchar(240))`);
    await q.query(`CREATE INDEX "IDX_web_device_events_time" ON "web_device_events" ("at", "id")`);
    await q.query(`CREATE INDEX "IDX_web_device_events_device_time" ON "web_device_events" ("deviceId", "at")`);
  },
};
