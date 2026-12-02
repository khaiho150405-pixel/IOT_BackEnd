import type { WebMigration } from '../registry';

/** PS: web_push_subscriptions (entity in web/push/entities.ts). */
export const migration: WebMigration = {
  id: '0070_push_subscriptions',
  async up(q) {
    await q.query(`CREATE TABLE "web_push_subscriptions" ("id" varchar(36) PRIMARY KEY NOT NULL, "userId" varchar(64) NOT NULL, "familyId" varchar(64), "origin" varchar(200) NOT NULL, "endpoint" text NOT NULL, "endpointHash" varchar(64) NOT NULL, "p256dh" varchar(200) NOT NULL, "auth" varchar(64) NOT NULL, "status" varchar(16) NOT NULL, "failures" integer NOT NULL, "createdAt" datetime NOT NULL, "lastSuccessAt" datetime, CONSTRAINT "UQ_web_push_subscriptions_endpointHash" UNIQUE ("endpointHash"))`);
    await q.query(`CREATE INDEX "IDX_web_push_subscriptions_user" ON "web_push_subscriptions" ("userId")`);
  },
};
