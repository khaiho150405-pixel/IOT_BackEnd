import type { WebMigration } from '../registry';

/** web_idempotency (entity in web/db/entities.ts). */
export const migration: WebMigration = {
  id: '0002_idempotency',
  async up(q) {
    await q.query(`CREATE TABLE "web_idempotency" ("id" varchar(64) PRIMARY KEY NOT NULL, "userId" varchar(64) NOT NULL, "route" varchar(200) NOT NULL, "key" varchar(128) NOT NULL, "requestHash" varchar(64) NOT NULL, "state" varchar(16) NOT NULL, "status" integer, "body" text, "createdAt" datetime NOT NULL, "expiresAt" datetime NOT NULL)`);
    await q.query(`CREATE INDEX "IDX_6d1c1dffa748d567f1108e3555" ON "web_idempotency" ("expiresAt")`);
  },
};
