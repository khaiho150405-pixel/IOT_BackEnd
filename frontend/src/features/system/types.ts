/** Hình dữ liệu của GET /api/system/metrics và GET/PATCH /api/assistant/settings (backend web/system, web/assistant-settings). */

export type ServiceState = 'ok' | 'degraded' | 'down';
export type ProviderChoice = 'qwen' | 'gemini';

export interface StageValue { ms: number | null; note: string | null }

export interface Effective {
  provider: 'qwen' | 'gemini' | 'rules' | 'none';
  label: string;
  reason: string | null;
  gemini: { keyConfigured: boolean; usable: boolean; reason: string | null };
}

export interface SystemMetrics {
  at: string;
  host: {
    machine: { cpuPercent: number | null; cores: number; memoryUsedBytes: number; memoryTotalBytes: number; memoryPercent: number };
    process: { cpuPercent: number | null; rssBytes: number; heapUsedBytes: number; uptimeS: number };
  };
  gpu: {
    available: boolean;
    devices: { name: string; utilPercent: number | null; memoryUsedMiB: number | null; memoryTotalMiB: number | null }[];
    reason: string | null;
    checkedAt: string;
  };
  services: {
    ollama: { state: ServiceState; reachable: boolean; model: string; modelReady: boolean | null; loaded: boolean | null;
      latencyMs: number | null; checkedAt: string; message: string };
    bridge: { state: ServiceState; reachable: boolean; asr: string | null; tts: string | null; latencyMs: number | null; checkedAt: string; message: string };
    gemini: { state: ServiceState | 'missing_key'; keyConfigured: boolean; inUse: boolean; message: string };
  };
  assistant: { version: number; provider: ProviderChoice; fallbackEnabled: boolean; effective: Effective; voiceNote: string | null };
  lastTurn: {
    id: string; deviceId: string; deviceName: string | null; at: string; source: 'mic' | 'keyboard' | null; intent: string;
    provider: string | null; outcome: string | null;
    stages: { asr: StageValue; llm: StageValue; tts: StageValue; total: StageValue };
  } | null;
}

export interface AssistantValues {
  wakeWordEnabled: boolean;
  wakeNames: string[];
  provider: ProviderChoice;
  voice: string;
  fallbackEnabled: boolean;
  asrMinConfidence: number | null;
}

export interface SettingsView {
  version: number;
  saved: boolean;
  updatedAt: string | null;
  values: AssistantValues;
  options: {
    voices: Record<ProviderChoice, { id: string; label: string }[]>;
    maxWakeNames: number;
    asrMinConfidence: { min: number; max: number; default: number };
  };
  effective: Effective;
  voiceNote: string | null;
}
