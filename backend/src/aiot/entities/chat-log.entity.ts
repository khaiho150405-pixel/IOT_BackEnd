import { EntitySchema } from 'typeorm';

/** Where the words came from: the ESP32 microphone or the keyboard of the app/dashboard. */
export type ChatSource = 'mic' | 'keyboard';
/**
 * How the turn ended. `failed` and `timeout` happen before an answer exists (no reply, never
 * part of the AI context); the others had an answer: `ok`, `tts_fallback` (spoke a prepared
 * phrase), `no_voice` (text only), `interrupted` (speaking stopped or failed midway).
 */
export type ChatOutcome = 'ok' | 'tts_fallback' | 'no_voice' | 'interrupted' | 'failed' | 'timeout';
export const NO_ANSWER_OUTCOMES: readonly ChatOutcome[] = ['failed', 'timeout'];

/** Milliseconds per stage (SPEC 6); null = not measured, not applicable or done together with another stage. */
export interface ChatLatency {
  /** Audio handed to the recogniser → text. Null for typed commands. */
  asrMs: number | null;
  /** Request to the model → decision. Null when code rules answered or ASR+LLM were one call. */
  llmMs: number | null;
  /** Speech request → audio ready (runs while the LED waits for its ACK: not added to the others). */
  ttsMs: number | null;
  /** End of capture / command received → answer shown. */
  totalMs: number | null;
  /** End of capture / command received → first audio frame sent to the board. */
  firstAudioMs: number | null;
}

export interface ChatLog extends Partial<ChatLatency> {
  id: string;
  deviceId: string;
  transcript: string;
  reply: string;
  intent: string;
  createdAt: Date;
  /** Null on rows written before package HT (PostgreSQL). */
  source?: ChatSource | null;
  /** Provider that actually answered, e.g. "ollama:qwen2.5:3b", "gemini:…", "rules". */
  provider?: string | null;
  outcome?: ChatOutcome | null;
}

/**
 * aiot_chat_log. PostgreSQL (DATABASE_URL): HistoryStore's own DataSource and migrations, as before.
 * SQLite: the shared DataSource (web/conversations/entities.ts registers it, migration 0030).
 */
export function chatLogEntity(postgres: boolean) {
  return new EntitySchema<ChatLog>({
    name: 'ChatLog', tableName: 'aiot_chat_log',
    columns: {
      id: postgres ? { type: 'uuid', primary: true } : { type: String, length: 36, primary: true },
      deviceId: { type: String, length: 64 },
      transcript: { type: 'text' }, reply: { type: 'text' },
      intent: { type: String, length: 64 }, createdAt: { type: postgres ? 'timestamptz' : 'datetime' },
      source: { type: String, length: 16, nullable: true },
      provider: { type: String, length: 80, nullable: true },
      outcome: { type: String, length: 16, nullable: true },
      asrMs: { type: Number, nullable: true },
      llmMs: { type: Number, nullable: true },
      ttsMs: { type: Number, nullable: true },
      totalMs: { type: Number, nullable: true },
      firstAudioMs: { type: Number, nullable: true },
    },
    // PostgreSQL has its index from HistoryStore's migration.
    indices: postgres ? [] : [{ name: 'IDX_aiot_chat_log_device_time_id', columns: ['deviceId', 'createdAt', 'id'] }],
  });
}

/** The PostgreSQL entity (kept under its old name). */
export const ChatLogEntity = chatLogEntity(true);
