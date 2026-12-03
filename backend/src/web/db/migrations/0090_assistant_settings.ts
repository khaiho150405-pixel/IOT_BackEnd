import type { WebMigration } from '../registry';

/** AI: web_assistant_settings (thực thể ở web/assistant-settings/entities.ts). */
export const migration: WebMigration = {
  id: '0090_assistant_settings',
  async up(q) {
    await q.query(`CREATE TABLE "web_assistant_settings" ("id" varchar(16) PRIMARY KEY NOT NULL, "version" integer NOT NULL, "settings" text NOT NULL, "updatedAt" datetime NOT NULL, "updatedBy" varchar(64))`);
  },
};
