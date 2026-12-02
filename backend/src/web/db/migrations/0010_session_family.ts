import type { WebMigration } from '../registry';

/** BM: refresh tokens of one sign-in share a family (rotation keeps it; logout and reuse revoke it whole). */
export const migration: WebMigration = {
  id: '0010_session_family',
  async up(q) {
    await q.query('ALTER TABLE "aiot_refresh_tokens" ADD COLUMN "familyId" varchar(64)');
    await q.query('CREATE INDEX "IDX_a478bc18d4ffa460a13261723b" ON "aiot_refresh_tokens" ("familyId")');
  },
};
