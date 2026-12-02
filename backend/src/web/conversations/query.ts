import type { ChatLog } from '../../aiot/entities/chat-log.entity';
import type { ChatQuery } from '../../aiot/history';
import { WebError } from '../errors';

export const DEFAULT_LIMIT = 30;
export const MAX_LIMIT = 100;

/** One turn as GET /conversations returns it. */
export interface ConversationItem {
  id: string;
  deviceId: string;
  at: string;
  source: ChatLog['source'];
  transcript: string;
  reply: string;
  intent: string;
  provider: string | null;
  outcome: ChatLog['outcome'];
  latency: { asrMs: number | null; llmMs: number | null; ttsMs: number | null; totalMs: number | null; firstAudioMs: number | null };
}

const invalid = (message: string): never => { throw new WebError('VALIDATION', message); };

export function encodeCursor(row: Pick<ChatLog, 'createdAt' | 'id'>): string {
  return Buffer.from(JSON.stringify([row.createdAt.getTime(), row.id])).toString('base64url');
}

export function decodeCursor(cursor: string): { at: number; id: string } {
  try {
    const [at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Number.isFinite(at) && typeof id === 'string' && id.length <= 64) return { at, id };
  } catch { /* falls through */ }
  return invalid('cursor không hợp lệ.');
}

function date(value: unknown, name: string): Date | undefined {
  if (value === undefined || value === '') return undefined;
  const parsed = typeof value === 'string' ? new Date(value) : new Date(NaN);
  return Number.isNaN(parsed.getTime()) ? invalid(`${name} phải là thời điểm ISO.`) : parsed;
}

function text(value: unknown, name: string, max: number): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || [...value].length > max) return invalid(`${name} dài tối đa ${max} ký tự.`);
  return value.trim() || undefined;
}

/** ?q=&intent=&source=&from=&to=&cursor=&limit= → the store query (400 VALIDATION on bad input). */
export function parseConversationQuery(raw: Record<string, unknown>): ChatQuery {
  let limit = DEFAULT_LIMIT;
  if (raw.limit !== undefined && raw.limit !== '') {
    limit = Number(raw.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) invalid(`limit phải từ 1 đến ${MAX_LIMIT}.`);
  }
  const source = raw.source === undefined || raw.source === '' ? undefined : raw.source;
  if (source !== undefined && source !== 'mic' && source !== 'keyboard') invalid('source phải là mic hoặc keyboard.');
  const intent = text(raw.intent, 'intent', 64);
  if (intent && !/^[a-z_]+$/.test(intent)) invalid('intent không hợp lệ.');
  const from = date(raw.from, 'from'), to = date(raw.to, 'to');
  if (from && to && from > to) invalid('from phải trước to.');
  const cursor = text(raw.cursor, 'cursor', 200);
  return { q: text(raw.q, 'q', 200), intent, source: source as ChatQuery['source'], from, to,
    after: cursor ? decodeCursor(cursor) : undefined, limit };
}

export function toItem(row: ChatLog): ConversationItem {
  return {
    id: row.id, deviceId: row.deviceId, at: row.createdAt.toISOString(), source: row.source ?? null,
    transcript: row.transcript, reply: row.reply, intent: row.intent, provider: row.provider ?? null, outcome: row.outcome ?? null,
    latency: { asrMs: row.asrMs ?? null, llmMs: row.llmMs ?? null, ttsMs: row.ttsMs ?? null, totalMs: row.totalMs ?? null,
      firstAudioMs: row.firstAudioMs ?? null },
  };
}
