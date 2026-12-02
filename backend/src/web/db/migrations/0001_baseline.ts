import type { WebMigration } from '../registry';

/**
 * The schema TypeORM `synchronize` created at HEAD acb9690 (same DDL and index names), so a
 * database from before the web app upgrades without change. IF NOT EXISTS: no-op on such a file.
 */
export const migration: WebMigration = {
  id: '0001_baseline',
  async up(q) {
    for (const sql of [
      `CREATE TABLE IF NOT EXISTS "aiot_users" ("id" varchar(64) PRIMARY KEY NOT NULL, "username" varchar(64) NOT NULL, "displayName" varchar(120) NOT NULL, "passwordHash" varchar(255) NOT NULL, "role" varchar(16) NOT NULL, "active" boolean NOT NULL DEFAULT (1), "expiresAt" datetime, "tokenVersion" integer NOT NULL DEFAULT (0), "createdAt" datetime NOT NULL, "updatedAt" datetime NOT NULL, CONSTRAINT "UQ_5b8e375b7251479b42f064f398f" UNIQUE ("username"))`,
      `CREATE TABLE IF NOT EXISTS "aiot_rooms" ("id" varchar(64) PRIMARY KEY NOT NULL, "name" varchar(120) NOT NULL, "createdAt" datetime NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS "aiot_devices" ("id" varchar(64) PRIMARY KEY NOT NULL, "name" varchar(120) NOT NULL, "roomId" varchar(64), "createdAt" datetime NOT NULL, "lastSeenAt" datetime)`,
      `CREATE TABLE IF NOT EXISTS "aiot_permissions" ("id" varchar(64) PRIMARY KEY NOT NULL, "userId" varchar(64) NOT NULL, "deviceId" varchar(64), "roomId" varchar(64), "canControl" boolean NOT NULL DEFAULT (0), "canChat" boolean NOT NULL DEFAULT (0), "createdAt" datetime NOT NULL)`,
      `CREATE INDEX IF NOT EXISTS "IDX_54e442838eefc4135c795cbb57" ON "aiot_permissions" ("userId")`,
      `CREATE TABLE IF NOT EXISTS "aiot_refresh_tokens" ("id" varchar(64) PRIMARY KEY NOT NULL, "userId" varchar(64) NOT NULL, "tokenHash" varchar(128) NOT NULL, "expiresAt" datetime NOT NULL, "createdAt" datetime NOT NULL, "revokedAt" datetime, "userAgent" varchar(200) NOT NULL DEFAULT (''), CONSTRAINT "UQ_bb5f28a132843406b47ed608f2b" UNIQUE ("tokenHash"))`,
      `CREATE TABLE IF NOT EXISTS "aiot_audit_logs" ("id" varchar(64) PRIMARY KEY NOT NULL, "at" datetime NOT NULL, "userId" varchar(64), "username" varchar(64) NOT NULL, "source" varchar(16) NOT NULL, "action" varchar(64) NOT NULL, "deviceId" varchar(64), "detail" text NOT NULL, "result" varchar(16) NOT NULL, "ip" varchar(64) NOT NULL DEFAULT (''))`,
      `CREATE INDEX IF NOT EXISTS "IDX_a65315689d4a7fd50ee8bb4598" ON "aiot_audit_logs" ("at")`,
      `CREATE INDEX IF NOT EXISTS "IDX_a4587e8504e9253d948bab9221" ON "aiot_audit_logs" ("userId")`,
      `CREATE TABLE IF NOT EXISTS "aiot_sensor_readings" ("id" varchar(100) PRIMARY KEY NOT NULL, "deviceId" varchar(64) NOT NULL, "at" datetime NOT NULL, "temperature" float NOT NULL, "humidity" float NOT NULL, "temperatureMin" float NOT NULL, "temperatureMax" float NOT NULL, "humidityMin" float NOT NULL, "humidityMax" float NOT NULL, "samples" integer NOT NULL DEFAULT (0))`,
      `CREATE INDEX IF NOT EXISTS "IDX_ebd54d0b6b870b885df8052b73" ON "aiot_sensor_readings" ("deviceId", "at")`,
      `CREATE INDEX IF NOT EXISTS "IDX_d6b22cbe2075ae93bcde97d57d" ON "aiot_sensor_readings" ("at")`,
    ]) await q.query(sql);
  },
};
