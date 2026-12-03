import type { WebMigration } from '../registry';

/** web_device_diagnostics and web_device_boots (entities in web/device-control/entities.ts). */
export const migration: WebMigration = {
  id: '0020_device_diagnostics',
  async up(q) {
    await q.query(`CREATE TABLE "web_device_diagnostics" ("deviceId" varchar(64) PRIMARY KEY NOT NULL, "sampledAt" datetime NOT NULL, "uptimeMs" float, "rssiDbm" integer, "resetReason" integer, "bootAt" datetime)`);
    await q.query(`CREATE TABLE "web_device_boots" ("id" varchar(36) PRIMARY KEY NOT NULL, "deviceId" varchar(64) NOT NULL, "bootAt" datetime NOT NULL, "resetReason" integer, "previousUptimeMs" float, "observedAt" datetime NOT NULL)`);
    await q.query(`CREATE INDEX "IDX_web_device_boots_device_time" ON "web_device_boots" ("deviceId", "observedAt")`);
  },
};
