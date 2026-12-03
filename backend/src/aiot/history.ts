import { Inject, Injectable, OnModuleInit, OnModuleDestroy, Optional } from '@nestjs/common';
import { Brackets, DataSource, MigrationInterface, QueryRunner, Repository } from 'typeorm';
import { DateUtils } from 'typeorm/util/DateUtils';
import { randomUUID } from 'node:crypto';
import { ChatLog, ChatLogEntity, ChatOutcome, ChatSource, NO_ANSWER_OUTCOMES } from './entities/chat-log.entity';
import { DatabaseService } from '../web/db/database.service';
import { LiveEvents } from '../web/live/live-events';

class InitialAiot1700000000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`CREATE TABLE "aiot_chat_log" (
      "id" uuid PRIMARY KEY, "deviceId" varchar(64) NOT NULL,
      "transcript" text NOT NULL, "reply" text NOT NULL,
      "intent" varchar(64) NOT NULL, "createdAt" timestamptz NOT NULL)`);
    await q.query('CREATE INDEX ON "aiot_chat_log" ("deviceId", "createdAt" DESC)');
  }
  async down(q: QueryRunner) { await q.query('DROP TABLE "aiot_chat_log"'); }
}

/** HT: source, provider, outcome and stage timings (all nullable: older rows keep "Chưa đo"). */
class ChatLatency1764720000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE "aiot_chat_log" ADD COLUMN IF NOT EXISTS "source" varchar(16),
      ADD COLUMN IF NOT EXISTS "provider" varchar(80), ADD COLUMN IF NOT EXISTS "outcome" varchar(16),
      ADD COLUMN IF NOT EXISTS "asrMs" integer, ADD COLUMN IF NOT EXISTS "llmMs" integer, ADD COLUMN IF NOT EXISTS "ttsMs" integer,
      ADD COLUMN IF NOT EXISTS "totalMs" integer, ADD COLUMN IF NOT EXISTS "firstAudioMs" integer`);
    await q.query('CREATE INDEX IF NOT EXISTS "IDX_aiot_chat_log_device_time_id" ON "aiot_chat_log" ("deviceId", "createdAt" DESC, "id" DESC)');
  }
  async down(q: QueryRunner) {
    await q.query('DROP INDEX IF EXISTS "IDX_aiot_chat_log_device_time_id"');
    for (const column of ['source', 'provider', 'outcome', 'asrMs', 'llmMs', 'ttsMs', 'totalMs', 'firstAudioMs'])
      await q.query(`ALTER TABLE "aiot_chat_log" DROP COLUMN IF EXISTS "${column}"`);
  }
}

/** What the gateway knows about a turn when the answer is ready. */
export type TurnFacts = Partial<Pick<ChatLog, 'id' | 'source' | 'provider' | 'outcome' | 'asrMs' | 'llmMs' | 'ttsMs' | 'totalMs' | 'firstAudioMs'>>;
/** What only becomes known after the answer was shown (speech, first audio, final outcome). */
export type TurnEnd = Partial<Pick<ChatLog, 'outcome' | 'ttsMs' | 'firstAudioMs'>>;

export interface ChatQuery {
  /** Words in the transcript or the reply (case-insensitive for ASCII). */
  q?: string;
  intent?: string;
  source?: ChatSource;
  from?: Date;
  to?: Date;
  /** Continue after this row (newest first). */
  after?: { at: number; id: string };
  limit: number;
}

/** Turns the AI sees as recent conversation (unchanged from before HT). */
export const CONTEXT_TURNS = 5;
/** Without a database (unit tests) each device keeps this many turns in memory. */
const MEMORY_TURNS = 200;

const answered = (row: ChatLog) => !row.outcome || !NO_ANSWER_OUTCOMES.includes(row.outcome);
const newestFirst = (a: ChatLog, b: ChatLog) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/**
 * Conversation log. PostgreSQL when DATABASE_URL is set (own DataSource, as before), otherwise the
 * shared SQLite DataSource; in memory only when there is no DatabaseService (unit tests).
 */
@Injectable()
export class HistoryStore implements OnModuleInit, OnModuleDestroy {
  private db?: DataSource;
  private memory = new Map<string, ChatLog[]>();
  constructor(
    @Optional() @Inject(DatabaseService) private readonly database?: DatabaseService,
    @Optional() @Inject(LiveEvents) private readonly events?: LiveEvents,
  ) {}

  async onModuleInit() {
    if (!process.env.DATABASE_URL) {
      if (!this.database) console.warn('No database: conversation history is in memory only.');
      return;
    }
    this.db = new DataSource({ type: 'postgres', url: process.env.DATABASE_URL,
      entities: [ChatLogEntity], migrations: [InitialAiot1700000000000, ChatLatency1764720000000],
      migrationsRun: true, synchronize: false });
    await this.db.initialize();
  }

  private async store(): Promise<{ repo: Repository<ChatLog>; postgres: boolean } | undefined> {
    if (this.db) return { repo: this.db.getRepository(ChatLogEntity), postgres: true };
    if (!this.database || process.env.DATABASE_URL) return undefined;
    return { repo: (await this.database.dataSource()).getRepository<ChatLog>('ChatLog'), postgres: false };
  }

  /** SQLite keeps datetimes as UTC text: compare with the same text. */
  private static at(date: Date, postgres: boolean): Date | string {
    return postgres ? date : DateUtils.mixedDateToUtcDatetimeString(date) as string;
  }

  /** The short context window given to the AI: the last 5 answered turns, oldest first. */
  async recent(deviceId: string): Promise<ChatLog[]> {
    const store = await this.store();
    if (!store) return (this.memory.get(deviceId) || []).filter(answered).slice(-CONTEXT_TURNS);
    const rows = await store.repo.createQueryBuilder('c')
      .where('c.deviceId = :deviceId', { deviceId })
      .andWhere(new Brackets(w => w.where('c.outcome IS NULL').orWhere('c.outcome NOT IN (:...none)', { none: NO_ANSWER_OUTCOMES })))
      .orderBy('c.createdAt', 'DESC').addOrderBy('c.id', 'DESC').take(CONTEXT_TURNS).getMany();
    return rows.map(row => ({ ...row, createdAt: new Date(row.createdAt) })).reverse();
  }

  /** Saves a turn and announces it (conversation.created). Returns its id. */
  async add(deviceId: string, transcript: string, reply: string, intent: string, facts: TurnFacts = {}): Promise<string> {
    const row: ChatLog = {
      id: facts.id ?? randomUUID(), deviceId, transcript, reply, intent, createdAt: new Date(),
      source: facts.source ?? null, provider: facts.provider ?? null, outcome: facts.outcome ?? null,
      asrMs: facts.asrMs ?? null, llmMs: facts.llmMs ?? null, ttsMs: facts.ttsMs ?? null,
      totalMs: facts.totalMs ?? null, firstAudioMs: facts.firstAudioMs ?? null,
    };
    const store = await this.store();
    if (store) await store.repo.insert(row);
    else {
      if (!this.memory.has(deviceId) && this.memory.size >= 100) this.memory.delete(this.memory.keys().next().value!);
      this.memory.set(deviceId, [...(this.memory.get(deviceId) || []), row].slice(-MEMORY_TURNS));
    }
    this.events?.publish({ type: 'conversation.created', deviceId, refId: row.id });
    return row.id;
  }

  /** Fills in what happened after the answer was shown. */
  async finish(id: string, end: TurnEnd): Promise<void> {
    const patch = Object.fromEntries(Object.entries(end).filter(([, value]) => value !== undefined));
    if (!Object.keys(patch).length) return;
    const store = await this.store();
    if (store) { await store.repo.update({ id }, patch); return; }
    for (const rows of this.memory.values()) {
      const row = rows.find(r => r.id === id);
      if (row) Object.assign(row, patch);
    }
  }

  /** Newest first, stable on equal times (createdAt, then id); `limit + 1` rows tell whether more exist. */
  async search(deviceId: string, query: ChatQuery): Promise<{ items: ChatLog[]; more: boolean }> {
    const store = await this.store();
    if (!store) {
      const words = query.q?.toLowerCase();
      const rows = (this.memory.get(deviceId) || []).filter(row =>
        (!words || row.transcript.toLowerCase().includes(words) || row.reply.toLowerCase().includes(words)) &&
        (!query.intent || row.intent === query.intent) && (!query.source || row.source === query.source) &&
        (!query.from || row.createdAt >= query.from) && (!query.to || row.createdAt <= query.to) &&
        (!query.after || row.createdAt.getTime() < query.after.at ||
          (row.createdAt.getTime() === query.after.at && row.id < query.after.id))).sort(newestFirst);
      return { items: rows.slice(0, query.limit), more: rows.length > query.limit };
    }
    const at = (date: Date) => HistoryStore.at(date, store.postgres);
    const builder = store.repo.createQueryBuilder('c').where('c.deviceId = :deviceId', { deviceId });
    if (query.q) {
      const pattern = `%${query.q.toLowerCase().replace(/[\\%_]/g, char => `\\${char}`)}%`;
      builder.andWhere(new Brackets(w => w.where("LOWER(c.transcript) LIKE :pattern ESCAPE '\\'", { pattern })
        .orWhere("LOWER(c.reply) LIKE :pattern ESCAPE '\\'", { pattern })));
    }
    if (query.intent) builder.andWhere('c.intent = :intent', { intent: query.intent });
    if (query.source) builder.andWhere('c.source = :source', { source: query.source });
    if (query.from) builder.andWhere('c.createdAt >= :from', { from: at(query.from) });
    if (query.to) builder.andWhere('c.createdAt <= :to', { to: at(query.to) });
    if (query.after) {
      const cursorAt = at(new Date(query.after.at)), cursorId = query.after.id;
      builder.andWhere(new Brackets(w => w.where('c.createdAt < :cursorAt', { cursorAt })
        .orWhere(new Brackets(same => same.where('c.createdAt = :cursorAt', { cursorAt }).andWhere('c.id < :cursorId', { cursorId })))));
    }
    const rows = await builder.orderBy('c.createdAt', 'DESC').addOrderBy('c.id', 'DESC').take(query.limit + 1).getMany();
    const items = rows.map(row => ({ ...row, createdAt: new Date(row.createdAt) }));
    return { items: items.slice(0, query.limit), more: items.length > query.limit };
  }

  async onModuleDestroy() { if (this.db?.isInitialized) await this.db.destroy(); }
}

export type { ChatOutcome, ChatSource };
