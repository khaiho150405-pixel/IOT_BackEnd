import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { AiotService, envAssistantConfig } from '../../aiot/aiot.service';
import type { AssistantConfig } from '../../aiot/aiot.service';
import type { AuthUser } from '../../auth/auth.service';
import { DatabaseService } from '../db/database.service';
import { WebError } from '../errors';
import { LiveEvents } from '../live/live-events';
import { ServiceProbes } from '../system/probes';
import type { BridgeProbe, OllamaProbe } from '../system/probes';
import type { AssistantSettingsRow } from './entities';
import { CONFIDENCE, MAX_WAKE_NAMES, VOICES, defaultConfidence, defaultValues, effectiveProvider, parsePatch, readStored, toConfig } from './settings';
import type { AssistantValues, Effective } from './settings';

const ROW_ID = 'main';

/** GET/PATCH /api/assistant/settings trả về đúng hình này. Không có khóa hay địa chỉ nội bộ. */
export interface SettingsView {
  /** 0 khi chủ chưa lưu lần nào (đang theo .env). PATCH phải gửi đúng số này. */
  version: number;
  saved: boolean;
  updatedAt: string | null;
  values: AssistantValues;
  options: {
    voices: typeof VOICES;
    maxWakeNames: number;
    asrMinConfidence: { min: number; max: number; default: number };
  };
  /** Nhà cung cấp lượt kế tiếp thật sự dùng, và lý do khi Gemini/Qwen không dùng được. */
  effective: Effective;
  /** Giải thích về giọng đọc (thiếu cầu nối, cầu nối chưa nhận chọn giọng...); null khi không có gì. */
  voiceNote: string | null;
}

/**
 * Cài đặt trợ lý có phiên bản (gói AI). Lưu một dòng trong SQLite; chưa lưu thì theo .env.
 * AiotService đọc qua useConfig() và gateway chụp một bản lúc bắt đầu mỗi lượt.
 */
@Injectable()
export class AssistantSettingsService implements OnModuleInit {
  private stored?: { version: number; values: AssistantValues; updatedAt: Date };
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(AiotService) private readonly ai: AiotService,
    @Inject(LiveEvents) private readonly events: LiveEvents,
    @Inject(ServiceProbes) private readonly probes: ServiceProbes,
  ) {}

  async onModuleInit() {
    this.ai.useConfig(() => this.config());
    try {
      const row = await (await this.repo()).findOneBy({ id: ROW_ID });
      const values = row ? readStored(row.settings) : undefined;
      if (row && !values) console.warn('Assistant settings in the database are invalid; using .env until they are saved again.');
      if (row && values) this.stored = { version: row.version, values, updatedAt: new Date(row.updatedAt) };
    } catch (error) {
      console.warn(`Assistant settings not loaded: ${(error as Error).message}. Using .env.`);
    }
  }

  private async repo() { return (await this.database.dataSource()).getRepository<AssistantSettingsRow>('WebAssistantSettings'); }

  /** Cấu hình cho lượt mới: giá trị đã lưu, hoặc .env (đọc lại mỗi lần) khi chưa lưu. */
  config(): AssistantConfig { return this.stored ? toConfig(this.stored.values) : envAssistantConfig(); }

  values(): AssistantValues { return this.stored ? { ...this.stored.values, wakeNames: [...this.stored.values.wakeNames] } : defaultValues(); }

  version(): number { return this.stored?.version ?? 0; }

  effective(ollama: OllamaProbe, values = this.values()): Effective {
    return effectiveProvider(values, { ollama, geminiKey: !!process.env.GEMINI_API_KEY, geminiIssue: this.ai.geminiIssue, now: Date.now() });
  }

  /** Giọng đọc: thiếu cầu nối, Piper, hoặc cầu nối chưa nhận chọn giọng theo lượt. */
  voiceNote(values: AssistantValues, bridge: BridgeProbe): string | null {
    if (values.provider !== 'qwen') return null;
    if (!bridge.reachable) return 'Cầu nối giọng nói không trả lời nên chưa tạo được giọng đọc trên máy; trợ lý vẫn trả lời bằng chữ trên web và OLED.';
    if (values.voice && process.env.LOCAL_PIPER_MODEL?.trim()) return 'Máy chủ đang đọc bằng Piper nên giọng Edge đã chọn chỉ dùng khi Piper lỗi.';
    if (values.voice && !bridge.voiceSelect)
      return 'Cầu nối giọng nói đang chạy chưa nhận chọn giọng theo lượt: vẫn đọc bằng giọng đặt lúc khởi động (LOCAL_TTS_VOICE).';
    return null;
  }

  async view(): Promise<SettingsView> {
    const values = this.values();
    const [ollama, bridge] = await Promise.all([this.probes.ollama(), this.probes.bridge()]);
    return {
      version: this.version(), saved: !!this.stored, updatedAt: this.stored?.updatedAt.toISOString() ?? null, values,
      options: { voices: VOICES, maxWakeNames: MAX_WAKE_NAMES, asrMinConfidence: { ...CONFIDENCE, default: defaultConfidence() } },
      effective: this.effective(ollama, values), voiceNote: this.voiceNote(values, bridge),
    };
  }

  /** PATCH: sai phiên bản → 409 VERSION_CONFLICT; các lần lưu nối tiếp nhau, không chen ngang. */
  update(body: unknown, user?: AuthUser | null): Promise<SettingsView> {
    const run = this.queue.then(() => this.save(body, user));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async save(body: unknown, user?: AuthUser | null): Promise<SettingsView> {
    const { version, values } = parsePatch(this.values(), body);
    if (version !== this.version())
      throw new WebError('VERSION_CONFLICT', 'Cài đặt vừa được đổi ở nơi khác. Tải lại để xem giá trị mới rồi lưu lại.', { currentVersion: this.version() });
    const row: AssistantSettingsRow = { id: ROW_ID, version: this.version() + 1, settings: JSON.stringify(values), updatedAt: new Date(),
      updatedBy: user?.username?.slice(0, 64) ?? null };
    await (await this.repo()).save(row);
    this.stored = { version: row.version, values, updatedAt: row.updatedAt };
    this.events.publish({ type: 'settings.changed', deviceId: null, refId: 'assistant' });
    return this.view();
  }
}
