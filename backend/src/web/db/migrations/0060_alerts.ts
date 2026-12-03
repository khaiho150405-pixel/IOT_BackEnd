import type { WebMigration } from '../registry';

/** CB: web_alert_events and web_alert_settings (entities in web/alerts/entities.ts). */
export const migration: WebMigration = {
  id: '0060_alerts',
  async up(q) {
    await q.query(`CREATE TABLE "web_alert_events" ("id" varchar(36) PRIMARY KEY NOT NULL, "deviceId" varchar(64) NOT NULL, "kind" varchar(32) NOT NULL, "state" varchar(16) NOT NULL, "message" text NOT NULL, "value" float, "threshold" float, "openedAt" datetime NOT NULL, "closedAt" datetime, "closeValue" float, "closeReason" varchar(16), "delivery" varchar(32), "deliveredAt" datetime)`);
    await q.query(`CREATE INDEX "IDX_web_alert_events_device_time" ON "web_alert_events" ("deviceId", "openedAt", "id")`);
    await q.query(`CREATE TABLE "web_alert_settings" ("id" varchar(16) PRIMARY KEY NOT NULL, "enabled" boolean NOT NULL, "temperatureHigh" float NOT NULL, "temperatureLow" float NOT NULL, "humidityHigh" float NOT NULL, "humidityLow" float NOT NULL, "holdSeconds" float NOT NULL, "version" integer NOT NULL, "source" varchar(32) NOT NULL, "updatedAt" datetime NOT NULL)`);
  },
};
