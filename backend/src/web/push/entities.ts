import { EntitySchema } from 'typeorm';

/**
 * One browser's Push subscription (SPEC "Cấu hình và Push"): owner, origin, endpoint (unique, kept
 * as its SHA-256 too for the unique index), subscription keys, dates and state. The API never
 * returns the endpoint or the keys.
 */
export interface PushSubscriptionRow {
  id: string;
  userId: string;
  /** Sign-in (refresh token family) that subscribed: its logout removes the subscription. */
  familyId: string | null;
  origin: string;
  endpoint: string;
  endpointHash: string;
  p256dh: string;
  auth: string;
  /** 'active' | 'failing' (last send failed, kept and retried). Gone ones (404/410) are deleted. */
  status: string;
  failures: number;
  createdAt: Date;
  lastSuccessAt: Date | null;
}

export function entities(postgres: boolean) {
  const date = postgres ? 'timestamptz' : 'datetime';
  return [
    new EntitySchema<PushSubscriptionRow>({
      name: 'WebPushSubscription', tableName: 'web_push_subscriptions',
      columns: {
        id: { type: String, length: 36, primary: true },
        userId: { type: String, length: 64 },
        familyId: { type: String, length: 64, nullable: true },
        origin: { type: String, length: 200 },
        endpoint: { type: 'text' },
        endpointHash: { type: String, length: 64, unique: true },
        p256dh: { type: String, length: 200 },
        auth: { type: String, length: 64 },
        status: { type: String, length: 16 },
        failures: { type: Number },
        createdAt: { type: date },
        lastSuccessAt: { type: date, nullable: true },
      },
      indices: [{ name: 'IDX_web_push_subscriptions_user', columns: ['userId'] }],
    }),
  ];
}
