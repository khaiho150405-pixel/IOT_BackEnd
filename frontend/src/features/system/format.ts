import type { StatusKind } from '../../ui';
import type { AssistantValues, Effective, ProviderChoice, SettingsView, StageValue } from './types';

const number = (value: number, digits: number) =>
  new Intl.NumberFormat('vi-VN', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);

/** "12,3 %"; null = chưa có số đo (lần đọc đầu tiên). */
export const formatPercent = (value: number | null) => (value === null ? 'Đang đo…' : `${number(value, 1)} %`);

/** Byte → "512 MB", "7,9 GB" (1 GB = 1024³ byte, như Task Manager). */
export function formatBytes(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${number(gb, 1)} GB` : `${number(bytes / 1024 ** 2, 0)} MB`;
}

export const formatMiB = (mib: number | null) => (mib === null ? '—' : `${number(mib, 0)} MiB`);

/** "850 ms", "1,2 s". */
export const formatMs = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${number(ms / 1000, 1)} s`);

export const systemMessage = (message: string) => message
  .replace(/^Model /, 'Mô hình ')
  .replace('chưa có model ', 'chưa có mô hình ')
  .replace('chưa cài driver', 'chưa cài trình điều khiển')
  .replace('luật trong code', 'luật xử lý lệnh cơ bản');

export const stageText = (stage: StageValue) => (stage.ms !== null ? formatMs(stage.ms) : systemMessage(stage.note ?? 'Chưa đo'));

/** Trạng thái dịch vụ → huy hiệu (biểu tượng kèm chữ, không chỉ màu). */
export function serviceBadge(state: string): { kind: StatusKind; label: string } {
  switch (state) {
    case 'ok': return { kind: 'online', label: 'Trực tuyến' };
    case 'degraded': return { kind: 'unconfirmed', label: 'Có sự cố' };
    case 'down': return { kind: 'offline', label: 'Ngoại tuyến' };
    case 'missing_key': return { kind: 'offline', label: 'Thiếu khóa' };
    default: return { kind: 'unknown', label: 'Không có số liệu' };
  }
}

export const PROVIDER_LABELS: Record<ProviderChoice, string> = { qwen: 'Qwen trên máy (Ollama)', gemini: 'Gemini (đám mây)' };

const RULES_LABEL = 'Luật xử lý lệnh cơ bản';

export const effectiveLabel = (effective: Effective) => effective.provider === 'rules' ? RULES_LABEL : effective.label;

export function fallbackLabel(provider: ProviderChoice): string {
  return provider === 'qwen' ?
    'Dự phòng đám mây: khi Qwen lỗi thì gửi câu nói sang Gemini' :
    'Dự phòng trên máy: khi Gemini không dùng được thì dùng Qwen';
}

export function providerLabel(provider: string | null): string {
  if (!provider) return 'Không rõ';
  if (provider === 'rules') return RULES_LABEL;
  if (provider === 'rules:ollama-failed') return `${RULES_LABEL} (Qwen lỗi)`;
  const [name = '', ...model] = provider.split(':');
  const label = name === 'ollama' ? 'Qwen (Ollama)' : name === 'gemini' ? 'Gemini' : name;
  return model.length ? `${label} · ${model.join(':')}` : label;
}

export const voiceLabel = (view: SettingsView, values: AssistantValues = view.values) =>
  view.options.voices[values.provider].find(voice => voice.id === values.voice)?.label ?? values.voice;

export const confidenceText = (view: SettingsView, values: AssistantValues = view.values) =>
  values.asrMinConfidence === null ? `Mặc định (${Math.round(view.options.asrMinConfidence.default * 100)} %)` :
    `${Math.round(values.asrMinConfidence * 100)} %`;

/** Bản nháp của form: chữ đúng như người dùng gõ, đổi sang giá trị API khi lưu. */
export interface Draft {
  provider: ProviderChoice;
  fallbackEnabled: boolean;
  wakeWordEnabled: boolean;
  names: string;
  voice: string;
  /** Phần trăm, '' = mặc định. */
  confidence: string;
}

export const toDraft = (values: AssistantValues): Draft => ({
  provider: values.provider, fallbackEnabled: values.fallbackEnabled, wakeWordEnabled: values.wakeWordEnabled,
  names: values.wakeNames.join(', '), voice: values.voice,
  confidence: values.asrMinConfidence === null ? '' : String(Math.round(values.asrMinConfidence * 100)),
});

/** Bản nháp → thân PATCH; lỗi nhập (tên, ngưỡng) được báo ngay, không gửi. */
export function fromDraft(draft: Draft, view: SettingsView): { values: AssistantValues } | { error: string } {
  const wakeNames = draft.names.split(/[,;|]/).map(name => name.trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (!wakeNames.length) return { error: 'Cần ít nhất một tên gọi.' };
  if (wakeNames.length > view.options.maxWakeNames) return { error: `Tối đa ${view.options.maxWakeNames} tên gọi.` };
  if (wakeNames.some(name => [...name].length < 2 || [...name].length > 30)) return { error: 'Mỗi tên gọi dài 2–30 ký tự.' };
  let asrMinConfidence: number | null = null;
  if (draft.confidence.trim()) {
    const percent = Number(draft.confidence.trim().replace(',', '.'));
    const { min, max } = view.options.asrMinConfidence;
    if (!Number.isFinite(percent) || percent < min * 100 || percent > max * 100)
      return { error: `Ngưỡng tin cậy phải từ ${Math.round(min * 100)} đến ${Math.round(max * 100)} %.` };
    asrMinConfidence = Math.round(percent) / 100;
  }
  const voice = view.options.voices[draft.provider].some(v => v.id === draft.voice) ? draft.voice : '';
  return { values: { provider: draft.provider, fallbackEnabled: draft.fallbackEnabled, wakeWordEnabled: draft.wakeWordEnabled, wakeNames, voice, asrMinConfidence } };
}

export const sameValues = (a: AssistantValues, b: AssistantValues) =>
  a.provider === b.provider && a.fallbackEnabled === b.fallbackEnabled && a.wakeWordEnabled === b.wakeWordEnabled &&
  a.wakeNames.join('|') === b.wakeNames.join('|') && a.voice === b.voice && a.asrMinConfidence === b.asrMinConfidence;
