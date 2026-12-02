import type { WebMigration } from '../registry';

/** HT: aiot_chat_log on SQLite (entity in aiot/entities/chat-log.entity.ts, registered by web/conversations/entities.ts). */
export const migration: WebMigration = {
  id: '0030_chat_log',
  async up(q) {
    await q.query(`CREATE TABLE "aiot_chat_log" ("id" varchar(36) PRIMARY KEY NOT NULL, "deviceId" varchar(64) NOT NULL, "transcript" text NOT NULL, "reply" text NOT NULL, "intent" varchar(64) NOT NULL, "createdAt" datetime NOT NULL, "source" varchar(16), "provider" varchar(80), "outcome" varchar(16), "asrMs" integer, "llmMs" integer, "ttsMs" integer, "totalMs" integer, "firstAudioMs" integer)`);
    await q.query(`CREATE INDEX "IDX_aiot_chat_log_device_time_id" ON "aiot_chat_log" ("deviceId", "createdAt", "id")`);
  },
};
