import { EntitySchema } from 'typeorm';

/** One row per (account, route, Idempotency-Key): the stored outcome of a state-changing request. */
export interface IdempotencyRecord {
  /** sha256 of userId, route and key. */
  id: string;
  userId: string;
  route: string;
  key: string;
  /** sha256 of the request body: the same key with another body is refused. */
  requestHash: string;
  state: 'running' | 'done';
  status: number | null;
  body: string | null;
  createdAt: Date;
  expiresAt: Date;
}

/** Entities of web/db (discovered by registry.ts like every web/<feature>/entities.ts). */
export function entities(postgres: boolean) {
  const date = postgres ? 'timestamptz' : 'datetime';
  return [
    new EntitySchema<IdempotencyRecord>({
      name: 'WebIdempotency', tableName: 'web_idempotency',
      columns: {
        id: { type: String, length: 64, primary: true },
        userId: { type: String, length: 64 },
        route: { type: String, length: 200 },
        key: { type: String, length: 128 },
        requestHash: { type: String, length: 64 },
        state: { type: String, length: 16 },
        status: { type: Number, nullable: true },
        body: { type: 'text', nullable: true },
        createdAt: { type: date },
        expiresAt: { type: date },
      },
      indices: [{ columns: ['expiresAt'] }],
    }),
  ];
}
