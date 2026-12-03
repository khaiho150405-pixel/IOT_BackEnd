import { z } from 'zod';
import { envAssistantConfig } from '../../aiot/aiot.service';
import type { AssistantConfig, GeminiIssue } from '../../aiot/aiot.service';
import { WebError } from '../errors';

/** Tên hiển thị của nhà cung cấp; trong cấu hình lượt "qwen" là đường Ollama. */
export type ProviderChoice = 'qwen' | 'gemini';

/** Các trường chủ được chỉnh (SPEC 4 "Hệ thống và trợ lý"). Không có trường bí mật nào. */
export interface AssistantValues {
  wakeWordEnabled: boolean;
  /** 1–3 tên gọi, ví dụ ["trợ lý"]. */
  wakeNames: string[];
  provider: ProviderChoice;
  /** '' = giọng mặc định của máy chủ. */
  voice: string;
  /** Qwen lỗi thì gửi sang Gemini (đám mây); Gemini không dùng được thì thử Qwen trên máy. */
  fallbackEnabled: boolean;
  /** Ngưỡng tin cậy nhận dạng giọng nói (0,3–0,95); null = mặc định theo model. */
  asrMinConfidence: number | null;
}

export interface VoiceOption { id: string; label: string }

/** Giọng chọn được theo nhà cung cấp; '' luôn có nghĩa "mặc định của máy chủ". */
export const VOICES: Record<ProviderChoice, VoiceOption[]> = {
  qwen: [
    { id: '', label: 'Mặc định của máy chủ' },
    { id: 'vi-VN-HoaiMyNeural', label: 'Hoài My (nữ, Edge TTS)' },
    { id: 'vi-VN-NamMinhNeural', label: 'Nam Minh (nam, Edge TTS)' },
  ],
  gemini: [
    { id: '', label: 'Mặc định của máy chủ' },
    ...['Kore', 'Aoede', 'Leda', 'Zephyr', 'Puck', 'Charon', 'Fenrir', 'Orus'].map(id => ({ id, label: `${id} (Gemini TTS)` })),
  ],
};

export const CONFIDENCE = { min: 0.3, max: 0.95 } as const;
export const MAX_WAKE_NAMES = 3;

/** Ngưỡng ASR mặc định khi chủ chưa đặt (giống AiotService). */
export function defaultConfidence(env: NodeJS.ProcessEnv = process.env): number {
  const configured = envAssistantConfig(env).asrMinConfidence;
  return configured ?? (/phowhisper/i.test(env.LOCAL_WHISPER_MODEL || '') ? 0.6 : 0.45);
}

const splitNames = (text: string) => text.split(/[|,;]/).map(name => name.trim()).filter(Boolean);

/** Giá trị ban đầu (chưa lưu lần nào): lấy từ .env để hành vi không đổi. */
export function defaultValues(env: NodeJS.ProcessEnv = process.env): AssistantValues {
  const config = envAssistantConfig(env);
  return {
    wakeWordEnabled: config.wakeWordEnabled, wakeNames: splitNames(config.wakeWords).slice(0, MAX_WAKE_NAMES),
    provider: config.provider === 'gemini' ? 'gemini' : 'qwen', voice: '', fallbackEnabled: false,
    asrMinConfidence: config.asrMinConfidence,
  };
}

/** Cấu hình một lượt chạy theo, từ giá trị đã lưu. */
export function toConfig(values: AssistantValues): AssistantConfig {
  return {
    provider: values.provider === 'gemini' ? 'gemini' : 'ollama', wakeWordEnabled: values.wakeWordEnabled,
    wakeWords: values.wakeNames.join('|'), voice: values.voice || null, fallback: values.fallbackEnabled,
    asrMinConfidence: values.asrMinConfidence,
  };
}

const wakeName = z.string().transform(name => name.normalize('NFC').trim().replace(/\s+/g, ' '))
  .refine(name => [...name].length >= 2 && [...name].length <= 30, 'Mỗi tên gọi dài 2–30 ký tự.')
  .refine(name => /^[\p{L}\p{N} ]+$/u.test(name), 'Tên gọi chỉ gồm chữ, số và khoảng trắng.');

const Values = z.object({
  wakeWordEnabled: z.boolean(),
  wakeNames: z.array(wakeName).min(1, 'Cần ít nhất một tên gọi.').max(MAX_WAKE_NAMES, `Tối đa ${MAX_WAKE_NAMES} tên gọi.`),
  provider: z.enum(['qwen', 'gemini']),
  voice: z.string().max(64),
  fallbackEnabled: z.boolean(),
  asrMinConfidence: z.number().min(CONFIDENCE.min).max(CONFIDENCE.max).nullable(),
}).strict();

const Patch = Values.partial().extend({ version: z.number().int().min(0) }).strict();

function check(values: AssistantValues): AssistantValues {
  const lowered = values.wakeNames.map(name => name.toLocaleLowerCase('vi'));
  if (new Set(lowered).size !== lowered.length) throw new WebError('VALIDATION', 'Các tên gọi phải khác nhau.');
  if (!VOICES[values.provider].some(voice => voice.id === values.voice))
    throw new WebError('VALIDATION', `Giọng "${values.voice}" không dùng được với ${values.provider === 'gemini' ? 'Gemini' : 'Qwen'}.`);
  return values;
}

/** Thân PATCH → phiên bản chủ đã thấy + giá trị mới (gộp với giá trị hiện tại). 400 VALIDATION nếu sai. */
export function parsePatch(current: AssistantValues, body: unknown): { version: number; values: AssistantValues } {
  const parsed = Patch.safeParse(body ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.join('.') || 'body';
    throw new WebError('VALIDATION', field === 'version' ? 'Thiếu version (phiên bản cài đặt đang xem).' :
      `${field}: ${issue?.message ?? 'không hợp lệ'}`);
  }
  const { version, ...patch } = parsed.data;
  const merged = { ...current, ...patch };
  // Đổi nhà cung cấp mà không chọn giọng: giọng của nhà cung cấp cũ không còn hợp lệ, về mặc định.
  if (patch.provider && patch.voice === undefined && !VOICES[merged.provider].some(v => v.id === merged.voice)) merged.voice = '';
  return { version, values: check(merged) };
}

/** Giá trị đã lưu đọc lại từ CSDL; sai cấu trúc thì undefined (dùng mặc định). */
export function readStored(json: string): AssistantValues | undefined {
  try {
    const parsed = Values.safeParse(JSON.parse(json));
    return parsed.success ? check(parsed.data) : undefined;
  } catch { return undefined; }
}

// ------------------------------------------------------------------ nhà cung cấp thực tế

export interface ProviderFacts {
  ollama: { reachable: boolean; modelReady: boolean | null; model: string };
  geminiKey: boolean;
  geminiIssue?: GeminiIssue;
  now: number;
}

export interface Effective {
  /** Ai sẽ hiểu lượt kế tiếp: Qwen, Gemini, luật trong code, hoặc không ai (lượt sẽ báo lỗi). */
  provider: 'qwen' | 'gemini' | 'rules' | 'none';
  label: string;
  /** Vì sao khác lựa chọn của chủ hoặc có thể không dùng được; null khi mọi thứ bình thường. */
  reason: string | null;
  gemini: { keyConfigured: boolean; usable: boolean; reason: string | null };
}

const LABELS: Record<Effective['provider'], string> = {
  qwen: 'Qwen trên máy (Ollama)', gemini: 'Gemini (đám mây)', rules: 'Luật trong code (chỉ hiểu lệnh rõ ràng)', none: 'Không có',
};
/** Lỗi Gemini còn được nhắc trong khoảng này. */
const ISSUE_MS = 10 * 60_000;

function clock(at: number): string {
  return new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Ho_Chi_Minh' }).format(at);
}

/** Lý do Qwen chưa dùng được, hoặc null. */
function qwenProblem(facts: ProviderFacts): string | null {
  if (!facts.ollama.reachable) return 'Ollama không trả lời';
  if (facts.ollama.modelReady === false) return `Ollama chưa có model ${facts.ollama.model}`;
  return null;
}

/** Nhà cung cấp lượt kế tiếp thật sự dùng và lý do, theo lựa chọn của chủ và tình trạng dịch vụ. */
export function effectiveProvider(values: AssistantValues, facts: ProviderFacts): Effective {
  const recentIssue = facts.geminiIssue && facts.now - facts.geminiIssue.at < ISSUE_MS ? facts.geminiIssue : undefined;
  const geminiReason = !facts.geminiKey ? 'Máy chủ chưa có khóa Gemini (GEMINI_API_KEY trong backend/.env).' :
    recentIssue ? `Lần gọi Gemini lúc ${clock(recentIssue.at)} bị lỗi: ${recentIssue.reason}` : null;
  const gemini = { keyConfigured: facts.geminiKey, usable: facts.geminiKey, reason: geminiReason };
  const result = (provider: Effective['provider'], reason: string | null): Effective => ({ provider, label: LABELS[provider], reason, gemini });
  const qwen = qwenProblem(facts);

  if (values.provider === 'qwen') {
    if (!qwen) return result('qwen', null);
    if (values.fallbackEnabled && facts.geminiKey)
      return result('gemini', `${qwen}: lượt sẽ gửi sang Gemini vì chủ đã bật dự phòng đám mây.`);
    return result('rules', `${qwen}: chỉ các lệnh rõ ràng (bật/tắt đèn, nhạc, nhiệt độ) còn hiểu được.` +
      (values.fallbackEnabled ? ' Dự phòng đám mây đã bật nhưng máy chủ chưa có khóa Gemini.' : ''));
  }
  if (facts.geminiKey) return result('gemini', recentIssue ? geminiReason : null);
  if (!values.fallbackEnabled)
    return result('none', 'Gemini không dùng được vì máy chủ chưa có khóa. Lượt trợ lý sẽ báo lỗi; bật dự phòng để dùng Qwen trên máy.');
  if (!qwen) return result('qwen', 'Gemini không dùng được vì máy chủ chưa có khóa: đang dùng Qwen trên máy (dự phòng).');
  return result('rules', `Gemini không dùng được vì máy chủ chưa có khóa, và ${qwen.charAt(0).toLowerCase()}${qwen.slice(1)}: chỉ các lệnh rõ ràng còn hiểu được.`);
}
