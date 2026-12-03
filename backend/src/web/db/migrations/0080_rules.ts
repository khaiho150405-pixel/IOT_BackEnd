import type { WebMigration } from '../registry';

/** LU: web_rules and web_rule_runs (entities in web/rules/entities.ts). */
export const migration: WebMigration = {
  id: '0080_rules',
  async up(q) {
    await q.query(`CREATE TABLE "web_rules" ("id" varchar(36) PRIMARY KEY NOT NULL, "deviceId" varchar(64) NOT NULL, "name" varchar(60) NOT NULL, "enabled" boolean NOT NULL, "condition" text NOT NULL, "action" text NOT NULL, "cooldownSeconds" integer NOT NULL, "maxPerHour" integer NOT NULL, "version" integer NOT NULL, "lastRunAt" datetime, "lastResult" varchar(16), "lastDetail" varchar(240), "createdBy" varchar(64), "createdAt" datetime NOT NULL, "updatedAt" datetime NOT NULL)`);
    await q.query(`CREATE INDEX "IDX_web_rules_device" ON "web_rules" ("deviceId")`);
    await q.query(`CREATE TABLE "web_rule_runs" ("id" varchar(120) PRIMARY KEY NOT NULL, "ruleId" varchar(36) NOT NULL, "deviceId" varchar(64) NOT NULL, "trigger" varchar(240) NOT NULL, "triggeredAt" datetime NOT NULL, "finishedAt" datetime, "result" varchar(16) NOT NULL, "detail" varchar(240), "ledConfirmed" boolean)`);
    await q.query(`CREATE INDEX "IDX_web_rule_runs_device_time" ON "web_rule_runs" ("deviceId", "triggeredAt")`);
    await q.query(`CREATE INDEX "IDX_web_rule_runs_rule_time" ON "web_rule_runs" ("ruleId", "triggeredAt")`);
  },
};
