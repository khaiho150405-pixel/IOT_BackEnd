import type { WebMigration } from '../registry';

/** LG2: web_led_acks, last LED on/off ACK per device ("Lần đổi gần nhất"; entity in web/device-control/entities.ts). */
export const migration: WebMigration = {
  id: '0110_led_acks',
  async up(q) {
    await q.query(`CREATE TABLE "web_led_acks" ("deviceId" varchar(64) PRIMARY KEY NOT NULL, "ackAt" datetime NOT NULL, "enabled" boolean NOT NULL)`);
  },
};
