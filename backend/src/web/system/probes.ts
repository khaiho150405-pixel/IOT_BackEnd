import { Injectable } from '@nestjs/common';

/**
 * Kiểm Ollama và voice bridge cho màn Hệ thống (SPEC 6 "Giám sát AI"): chỉ gọi endpoint đọc
 * (GET /api/tags, /api/ps, /health), không bao giờ chạy suy luận. Mỗi lần kiểm có timeout và
 * kết quả được dùng lại khoảng 5 giây, nên mở dashboard nhiều tab không làm nặng máy.
 * Thông báo không chứa địa chỉ nội bộ của dịch vụ.
 */
export const PROBE_TIMEOUT_MS = 1500;
export const PROBE_CACHE_MS = 5000;

type Fetch = typeof fetch;

export interface OllamaProbe {
  /** Dịch vụ có trả lời không. */
  reachable: boolean;
  model: string;
  /** Model đã tải về máy; null khi chưa biết (Ollama không trả lời). */
  modelReady: boolean | null;
  /** Model đang nằm trong bộ nhớ (GET /api/ps); null khi Ollama không cho biết. */
  loaded: boolean | null;
  latencyMs: number | null;
  checkedAt: string;
  message: string;
}

export interface BridgeProbe {
  reachable: boolean;
  /** Bộ nhận dạng (whisper/vosk) và bộ đọc (edge-tts/piper) cầu nối báo về. */
  asr: string | null;
  tts: string | null;
  /** Cầu nối có báo nhận giọng theo từng lượt (`voices` trong /health) hay không. */
  voiceSelect: boolean;
  latencyMs: number | null;
  checkedAt: string;
  message: string;
}

async function getJson(fetchImpl: Fetch, url: string, timeoutMs: number): Promise<{ status: number; body: any }> {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  const body = await response.json().catch(() => undefined);
  return { status: response.status, body };
}

const why = (error: unknown) => ((error as Error)?.name === 'TimeoutError' ?
  `quá ${String(PROBE_TIMEOUT_MS / 1000).replace('.', ',')} giây không trả lời` : 'không kết nối được');

const sameModel = (name: unknown, model: string) =>
  typeof name === 'string' && (name === model || name === `${model}:latest` || name.replace(/:latest$/, '') === model);

export async function probeOllama(baseUrl: string, model: string, fetchImpl: Fetch = fetch, timeoutMs = PROBE_TIMEOUT_MS): Promise<OllamaProbe> {
  const started = Date.now();
  const base = baseUrl.replace(/\/$/, '');
  const done = (fields: Omit<OllamaProbe, 'model' | 'checkedAt' | 'latencyMs'>, latency = true): OllamaProbe =>
    ({ model, checkedAt: new Date().toISOString(), latencyMs: latency ? Date.now() - started : null, ...fields });
  let tags: { status: number; body: any };
  try {
    tags = await getJson(fetchImpl, `${base}/api/tags`, timeoutMs);
  } catch (error) {
    return done({ reachable: false, modelReady: null, loaded: null, message: `Ollama ${why(error)}.` }, false);
  }
  if (tags.status !== 200 || !Array.isArray(tags.body?.models))
    return done({ reachable: false, modelReady: null, loaded: null, message: `Ollama trả lỗi HTTP ${tags.status}.` });
  const modelReady = tags.body.models.some((m: any) => sameModel(m?.name, model) || sameModel(m?.model, model));
  let loaded: boolean | null = null;
  try {
    const ps = await getJson(fetchImpl, `${base}/api/ps`, timeoutMs);
    if (ps.status === 200 && Array.isArray(ps.body?.models)) loaded = ps.body.models.some((m: any) => sameModel(m?.name, model) || sameModel(m?.model, model));
  } catch { /* /api/ps chỉ là thông tin thêm */ }
  return done({
    reachable: true, modelReady, loaded,
    message: !modelReady ? `Ollama chạy nhưng chưa có model ${model} (chạy "ollama pull ${model}").` :
      loaded === false ? `Model ${model} sẵn sàng, chưa nạp vào bộ nhớ (lượt đầu sẽ chậm hơn).` : `Model ${model} sẵn sàng.`,
  });
}

export async function probeBridge(baseUrl: string, fetchImpl: Fetch = fetch, timeoutMs = PROBE_TIMEOUT_MS): Promise<BridgeProbe> {
  const started = Date.now();
  const base = baseUrl.replace(/\/$/, '');
  const empty = { asr: null, tts: null, voiceSelect: false };
  try {
    const health = await getJson(fetchImpl, `${base}/health`, timeoutMs);
    const latencyMs = Date.now() - started, checkedAt = new Date().toISOString();
    if (health.status !== 200) return { reachable: false, ...empty, latencyMs, checkedAt, message: `Cầu nối giọng nói trả lỗi HTTP ${health.status}.` };
    const text = (value: unknown) => (typeof value === 'string' && value.length <= 40 ? value : null);
    const asr = text(health.body?.asr), tts = text(health.body?.tts);
    return {
      reachable: true, asr, tts, voiceSelect: Array.isArray(health.body?.voices), latencyMs, checkedAt,
      message: `Cầu nối giọng nói sẵn sàng${asr ? ` (nhận dạng: ${asr}${tts ? `, đọc: ${tts}` : ''})` : ''}.`,
    };
  } catch (error) {
    return { reachable: false, ...empty, latencyMs: null, checkedAt: new Date().toISOString(),
      message: `Cầu nối giọng nói ${why(error)}: lệnh nói qua mic và giọng đọc trên máy tạm không dùng được.` };
  }
}

/** Ollama và voice bridge của tiến trình này (cùng biến môi trường AiotService dùng), có cache. */
@Injectable()
export class ServiceProbes {
  private cache = new Map<string, { at: number; value: Promise<unknown> }>();
  fetchImpl: Fetch = (...args) => fetch(...args);
  cacheMs = PROBE_CACHE_MS;

  private cached<T>(key: string, run: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < this.cacheMs) return hit.value as Promise<T>;
    const value = run();
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  ollama(): Promise<OllamaProbe> {
    const url = process.env.OLLAMA_URL || 'http://127.0.0.1:11434', model = process.env.LOCAL_LLM_MODEL || 'qwen2.5:3b';
    return this.cached(`ollama|${url}|${model}`, () => probeOllama(url, model, this.fetchImpl));
  }

  bridge(): Promise<BridgeProbe> {
    const url = process.env.LOCAL_VOICE_BRIDGE_URL || 'http://127.0.0.1:8010';
    return this.cached(`bridge|${url}`, () => probeBridge(url, this.fetchImpl));
  }
}
