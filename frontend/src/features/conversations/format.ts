import type { StatusKind } from '../../ui';

export type ChatSource = 'mic' | 'keyboard';
export type ChatOutcome = 'ok' | 'tts_fallback' | 'no_voice' | 'interrupted' | 'failed' | 'timeout';

/** One turn from GET /api/devices/:id/conversations (backend web/conversations/query.ts). */
export interface ConversationItem {
  id: string;
  deviceId: string;
  at: string;
  source: ChatSource | null;
  transcript: string;
  reply: string;
  intent: string;
  provider: string | null;
  outcome: ChatOutcome | null;
  latency: { asrMs: number | null; llmMs: number | null; ttsMs: number | null; totalMs: number | null; firstAudioMs: number | null };
}

export interface ConversationPage {
  items: ConversationItem[];
  nextCursor: string | null;
}

export const INTENT_LABELS: Record<string, string> = {
  chat: 'Trò chuyện', environment: 'Môi trường', led_on: 'Bật đèn', led_off: 'Tắt đèn', led_style: 'Kiểu đèn',
  music_play: 'Phát nhạc', music_stop: 'Dừng nhạc', time: 'Giờ, ngày', weather: 'Thời tiết', schedule: 'Hẹn giờ',
  briefing: 'Bản tin sáng',
};

export const intentLabel = (intent: string) => INTENT_LABELS[intent] ?? (intent || 'Không rõ');

export const SOURCE_LABELS: Record<ChatSource, string> = { mic: 'Mic ESP32', keyboard: 'Bàn phím' };
export const sourceLabel = (source: ChatSource | null) => (source ? SOURCE_LABELS[source] : 'Không rõ nguồn');

const OUTCOMES: Record<ChatOutcome, { kind: StatusKind; label: string }> = {
  ok: { kind: 'confirmed', label: 'Đã trả lời' },
  tts_fallback: { kind: 'unconfirmed', label: 'Trả lời, giọng dự phòng' },
  no_voice: { kind: 'unconfirmed', label: 'Trả lời bằng chữ, không có tiếng' },
  interrupted: { kind: 'unconfirmed', label: 'Đang nói thì dừng' },
  failed: { kind: 'failed', label: 'Lỗi, chưa trả lời' },
  timeout: { kind: 'failed', label: 'Quá thời gian chờ' },
};

/** Rows written before latency was recorded have no outcome either. */
export const outcomeOf = (outcome: ChatOutcome | null) => (outcome ? OUTCOMES[outcome] : { kind: 'unknown' as const, label: 'Không rõ kết quả' });

export function providerLabel(provider: string | null): string {
  if (!provider) return 'Không rõ';
  if (provider === 'rules') return 'Luật trong code';
  if (provider === 'rules:ollama-failed') return 'Luật trong code (Qwen lỗi)';
  const [name = '', ...model] = provider.split(':');
  const label = name === 'ollama' ? 'Qwen (Ollama)' : name === 'gemini' ? 'Gemini' : name;
  return model.length ? `${label} · ${model.join(':')}` : label;
}

/** "850 ms", "1,2 s". */
export function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
}

export interface Stage {
  key: 'asr' | 'llm' | 'tts' | 'total' | 'firstAudio';
  label: string;
  value: string;
}

/**
 * Latency per stage in words (SPEC 6): stages that ran in parallel are shown side by side, never added.
 * Old turns: "Chưa đo". Typed command: ASR "Không áp dụng". One Gemini call for audio: "Không đo riêng".
 */
export function stages(item: Pick<ConversationItem, 'latency' | 'source' | 'provider' | 'outcome'>): Stage[] {
  const { latency, source, provider, outcome } = item;
  const measured = latency.totalMs !== null || outcome !== null;
  const gemini = provider?.startsWith('gemini') ?? false;
  const rules = provider?.startsWith('rules') ?? false;
  const value = (ms: number | null, otherwise: string) => (ms !== null ? formatMs(ms) : measured ? otherwise : 'Chưa đo');
  return [
    { key: 'asr', label: 'Nhận dạng (ASR)', value: source === 'keyboard' ? 'Không áp dụng' :
      value(latency.asrMs, gemini && source === 'mic' ? 'Không đo riêng' : 'Chưa đo') },
    { key: 'llm', label: 'Mô hình (LLM)', value: value(latency.llmMs, rules ? 'Không dùng mô hình' :
      gemini && source === 'mic' ? 'Không đo riêng' : 'Chưa đo') },
    { key: 'tts', label: 'Tạo giọng (TTS)', value: value(latency.ttsMs, outcome === 'no_voice' ? 'Không có tiếng' : 'Chưa đo') },
    { key: 'total', label: 'Tổng tới khi có trả lời', value: value(latency.totalMs, 'Chưa đo') },
    { key: 'firstAudio', label: 'Tới tiếng đầu tiên', value: value(latency.firstAudioMs, 'Không phát tiếng') },
  ];
}

export interface Filters {
  q: string;
  intent: string;
  source: '' | ChatSource;
  /** yyyy-mm-dd (local day), inclusive. */
  from: string;
  to: string;
}

export const NO_FILTERS: Filters = { q: '', intent: '', source: '', from: '', to: '' };

/** Query string for the API; local days become ISO instants (from 00:00 to 23:59:59.999). */
export function filterQuery(filters: Filters, cursor?: string | null, limit = 30): string {
  const params = new URLSearchParams();
  if (filters.q.trim()) params.set('q', filters.q.trim());
  if (filters.intent) params.set('intent', filters.intent);
  if (filters.source) params.set('source', filters.source);
  if (filters.from) params.set('from', new Date(`${filters.from}T00:00:00`).toISOString());
  if (filters.to) params.set('to', new Date(`${filters.to}T23:59:59.999`).toISOString());
  if (cursor) params.set('cursor', cursor);
  params.set('limit', String(limit));
  return params.toString();
}
