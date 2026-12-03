import { Inject, Injectable } from '@nestjs/common';
import { HistoryStore } from '../../aiot/history';
import { AuthService } from '../../auth/auth.service';
import { AssistantSettingsService } from '../assistant-settings/assistant-settings.service';
import type { Effective, ProviderChoice } from '../assistant-settings/settings';
import { HostSampler, readGpu, turnStages } from './metrics';
import type { GpuReading, HostMetrics, TurnStages } from './metrics';
import { ServiceProbes } from './probes';
import type { BridgeProbe, OllamaProbe } from './probes';

export type ServiceState = 'ok' | 'degraded' | 'down';
/** GPU đọc chậm hơn (gọi tiến trình ngoài) nên giữ lâu hơn probe. */
const GPU_CACHE_MS = 10_000;

export interface LastTurn {
  id: string;
  deviceId: string;
  deviceName: string | null;
  at: string;
  source: 'mic' | 'keyboard' | null;
  intent: string;
  provider: string | null;
  outcome: string | null;
  stages: TurnStages;
}

/** GET /api/system/metrics. Mọi số có đơn vị trong tên trường, phạm vi đo (máy/tiến trình) và giờ lấy. */
export interface SystemMetrics {
  at: string;
  host: HostMetrics;
  gpu: GpuReading;
  services: {
    ollama: OllamaProbe & { state: ServiceState };
    bridge: Omit<BridgeProbe, 'voiceSelect'> & { state: ServiceState };
    gemini: { state: ServiceState | 'missing_key'; keyConfigured: boolean; inUse: boolean; message: string };
  };
  assistant: { version: number; provider: ProviderChoice; fallbackEnabled: boolean; effective: Effective; voiceNote: string | null };
  lastTurn: LastTurn | null;
}

@Injectable()
export class SystemService {
  private readonly host = new HostSampler();
  private gpu?: { at: number; value: Promise<GpuReading> };
  /** Thay được trong test (máy không có GPU, nvidia-smi lỗi). */
  gpuReader: () => Promise<GpuReading> = () => readGpu();

  constructor(
    @Inject(ServiceProbes) private readonly probes: ServiceProbes,
    @Inject(AssistantSettingsService) private readonly settings: AssistantSettingsService,
    @Inject(HistoryStore) private readonly history: HistoryStore,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  private readGpu(): Promise<GpuReading> {
    if (!this.gpu || Date.now() - this.gpu.at >= GPU_CACHE_MS) this.gpu = { at: Date.now(), value: this.gpuReader() };
    return this.gpu.value;
  }

  /** Lượt hội thoại mới nhất trên mọi thiết bị (gói HT ghi), kèm thời gian từng khâu. */
  async lastTurn(): Promise<LastTurn | null> {
    const devices = await this.auth.listDevices();
    const rows = await Promise.all(devices.map(async device => (await this.history.search(device.id, { limit: 1 })).items[0]));
    const newest = rows.filter(row => !!row).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    if (!newest) return null;
    return {
      id: newest.id, deviceId: newest.deviceId, deviceName: devices.find(d => d.id === newest.deviceId)?.name ?? null,
      at: newest.createdAt.toISOString(), source: newest.source ?? null, intent: newest.intent, provider: newest.provider ?? null,
      outcome: newest.outcome ?? null, stages: turnStages(newest),
    };
  }

  async metrics(): Promise<SystemMetrics> {
    const [ollama, bridge, gpu, lastTurn] = await Promise.all([this.probes.ollama(), this.probes.bridge(), this.readGpu(), this.lastTurn()]);
    const values = this.settings.values();
    const effective = this.settings.effective(ollama, values);
    const { voiceSelect: _voiceSelect, ...bridgeView } = bridge;
    const inUse = effective.provider === 'gemini';
    const gemini = !effective.gemini.keyConfigured ?
      { state: 'missing_key' as const, message: effective.gemini.reason ?? 'Chưa có khóa Gemini.' } :
      effective.gemini.reason ? { state: 'degraded' as const, message: effective.gemini.reason } :
        { state: 'ok' as const, message: 'Có khóa Gemini trên máy chủ (không gọi thử để khỏi tốn hạn mức).' };
    return {
      at: new Date().toISOString(),
      host: this.host.read(),
      gpu,
      services: {
        ollama: { ...ollama, state: !ollama.reachable ? 'down' : ollama.modelReady === false ? 'degraded' : 'ok' },
        bridge: { ...bridgeView, state: bridge.reachable ? 'ok' : 'down' },
        gemini: { ...gemini, keyConfigured: effective.gemini.keyConfigured, inUse },
      },
      assistant: { version: this.settings.version(), provider: values.provider, fallbackEnabled: values.fallbackEnabled, effective,
        voiceNote: this.settings.voiceNote(values, bridge) },
      lastTurn,
    };
  }

}
