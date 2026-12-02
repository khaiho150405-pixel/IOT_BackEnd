import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { jsonResponse, setup } from '../control/test-utils';
import { SystemPage } from './SystemPage';
import { formatBytes, formatPercent, fromDraft, serviceBadge, stageText, toDraft } from './format';
import type { SettingsView, SystemMetrics } from './types';

const AT = '2026-12-02T08:00:00.000Z';

const metrics = (patch: Partial<SystemMetrics> = {}): SystemMetrics => ({
  at: AT,
  host: {
    machine: { cpuPercent: 12.34, cores: 8, memoryUsedBytes: 9.1 * 1024 ** 3, memoryTotalBytes: 15.8 * 1024 ** 3, memoryPercent: 57.6 },
    process: { cpuPercent: 1.2, rssBytes: 210 * 1024 ** 2, heapUsedBytes: 90 * 1024 ** 2, uptimeS: 3600 },
  },
  gpu: { available: false, devices: [], reason: 'Không có số liệu GPU: không tìm thấy nvidia-smi.', checkedAt: AT },
  services: {
    ollama: { state: 'ok', reachable: true, model: 'qwen2.5:3b', modelReady: true, loaded: true, latencyMs: 12, checkedAt: AT, message: 'Model qwen2.5:3b sẵn sàng.' },
    bridge: { state: 'ok', reachable: true, asr: 'whisper', tts: 'edge-tts', latencyMs: 8, checkedAt: AT, message: 'Cầu nối giọng nói sẵn sàng.' },
    gemini: { state: 'missing_key', keyConfigured: false, inUse: false, message: 'Máy chủ chưa có khóa Gemini (GEMINI_API_KEY trong backend/.env).' },
  },
  assistant: { version: 0, provider: 'qwen', fallbackEnabled: false, voiceNote: null,
    effective: { provider: 'qwen', label: 'Qwen trên máy (Ollama)', reason: null, gemini: { keyConfigured: false, usable: false, reason: 'Máy chủ chưa có khóa Gemini.' } } },
  lastTurn: {
    id: 't1', deviceId: 'esp-1', deviceName: 'Bàn học', at: AT, source: 'mic', intent: 'chat', provider: 'gemini:flash', outcome: 'ok',
    stages: { asr: { ms: null, note: 'Không đo riêng (Gemini nghe và hiểu trong một lần gọi)' }, llm: { ms: null, note: 'Không đo riêng' },
      tts: { ms: 820, note: null }, total: { ms: 2100, note: null } },
  },
  ...patch,
});

const settings = (patch: Partial<SettingsView> = {}): SettingsView => ({
  version: 0, saved: false, updatedAt: null,
  values: { wakeWordEnabled: true, wakeNames: ['trợ lý'], provider: 'qwen', voice: '', fallbackEnabled: false, asrMinConfidence: null },
  options: {
    voices: { qwen: [{ id: '', label: 'Mặc định của máy chủ' }, { id: 'vi-VN-NamMinhNeural', label: 'Nam Minh (nam, Edge TTS)' }],
      gemini: [{ id: '', label: 'Mặc định của máy chủ' }, { id: 'Kore', label: 'Kore (Gemini TTS)' }] },
    maxWakeNames: 3, asrMinConfidence: { min: 0.3, max: 0.95, default: 0.45 },
  },
  effective: metrics().assistant.effective, voiceNote: null, ...patch,
});

describe('system format', () => {
  it('numbers carry units', () => {
    expect(formatPercent(12.34)).toBe('12,3 %');
    expect(formatPercent(null)).toBe('Đang đo…');
    expect(formatBytes(512 * 1024 ** 2)).toBe('512 MB');
    expect(formatBytes(7.94 * 1024 ** 3)).toBe('7,9 GB');
    expect(stageText({ ms: 1250, note: null })).toBe('1,3 s');
    expect(stageText({ ms: null, note: 'Không áp dụng (lệnh gõ)' })).toBe('Không áp dụng (lệnh gõ)');
  });

  it('service states have an icon kind and words', () => {
    expect(serviceBadge('ok')).toEqual({ kind: 'online', label: 'Đang chạy' });
    expect(serviceBadge('down')).toEqual({ kind: 'failed', label: 'Không trả lời' });
    expect(serviceBadge('missing_key').label).toBe('Thiếu khóa');
  });

  it('form draft ↔ values: names split by commas, threshold in percent, input errors before sending', () => {
    const view = settings();
    expect(toDraft({ ...view.values, wakeNames: ['trợ lý', 'bông'], asrMinConfidence: 0.6 })).toMatchObject({ names: 'trợ lý, bông', confidence: '60' });
    expect(fromDraft({ ...toDraft(view.values), names: ' Bông ,  trợ   lý ', confidence: '70' }, view))
      .toEqual({ values: { ...view.values, wakeNames: ['Bông', 'trợ lý'], asrMinConfidence: 0.7 } });
    expect(fromDraft({ ...toDraft(view.values), names: ' , ' }, view)).toEqual({ error: 'Cần ít nhất một tên gọi.' });
    expect(fromDraft({ ...toDraft(view.values), names: 'a, b, c, d' }, view)).toEqual({ error: 'Tối đa 3 tên gọi.' });
    expect(fromDraft({ ...toDraft(view.values), confidence: '99' }, view)).toEqual({ error: 'Ngưỡng tin cậy phải từ 30 đến 95 %.' });
    // A voice of the other provider falls back to the server default.
    expect(fromDraft({ ...toDraft(view.values), provider: 'gemini', voice: 'vi-VN-NamMinhNeural' }, view)).toMatchObject({ values: { voice: '' } });
  });
});

type Handler = (path: string, init: RequestInit) => Response | Promise<Response>;
const api = (overrides: Partial<Record<'metrics' | 'settings' | 'patch', Handler>> = {}): Handler => (path, init) => {
  if (path === '/api/system/metrics') return overrides.metrics?.(path, init) ?? jsonResponse(200, metrics());
  if (path === '/api/assistant/settings' && init.method === 'PATCH') return overrides.patch?.(path, init) ?? jsonResponse(500, {});
  if (path === '/api/assistant/settings') return overrides.settings?.(path, init) ?? jsonResponse(200, settings());
  return jsonResponse(404, {});
};

describe('SystemPage', () => {
  it('shows each service, numbers with units and time, the GPU reason and the latest turn', async () => {
    const ctx = setup({ fetch: api({ metrics: () => jsonResponse(200, metrics({
      services: { ...metrics().services, ollama: { ...metrics().services.ollama, state: 'down', reachable: false, message: 'Ollama không kết nối được.' } },
      assistant: { ...metrics().assistant, effective: { ...metrics().assistant.effective, provider: 'rules', label: 'Luật trong code',
        reason: 'Ollama không trả lời: chỉ các lệnh rõ ràng còn hiểu được.' } },
    })) }) });
    ctx.renderUi(<SystemPage />);
    const ollama = await screen.findByTestId('svc-ollama');
    expect(ollama.dataset.state).toBe('down');
    expect(within(ollama).getByText('Không trả lời')).toBeTruthy();
    expect(screen.getByTestId('svc-bridge').dataset.state).toBe('ok');
    expect(within(screen.getByTestId('svc-gemini')).getByText('Thiếu khóa')).toBeTruthy();
    expect(screen.getByTestId('sys-effective').textContent).toContain('chỉ các lệnh rõ ràng');
    expect(screen.getByTestId('cpu-machine').textContent).toBe('12,3 %');
    expect(screen.getByTestId('ram-machine').textContent).toBe('9,1 GB / 15,8 GB');
    expect(screen.getByTestId('ram-process').textContent).toBe('210 MB');
    expect(screen.getByTestId('gpu').textContent).toContain('Không có số liệu GPU');
    expect(screen.getByTestId('metrics-at').textContent).toMatch(/^Số đo lúc \d{2}:\d{2}:\d{2}/);
    expect(screen.getByTestId('stage-asr').textContent).toContain('Không đo riêng');
    expect(screen.getByTestId('stage-tts').textContent).toContain('820 ms');
    expect(screen.getByTestId('stage-total').textContent).toContain('2,1 s');
  });

  it('saves the settings with the version seen, then shows what the server now applies', async () => {
    let sent: unknown;
    const saved = settings({ version: 1, saved: true, updatedAt: AT,
      values: { ...settings().values, wakeNames: ['Bông', 'trợ lý'], provider: 'gemini', voice: 'Kore', asrMinConfidence: 0.7 },
      effective: { provider: 'none', label: 'Không có', reason: 'Gemini không dùng được vì máy chủ chưa có khóa.', gemini: { keyConfigured: false, usable: false, reason: 'x' } } });
    const ctx = setup({ fetch: api({ patch: (_path, init) => { sent = JSON.parse(String(init.body)); return jsonResponse(200, saved); } }) });
    ctx.renderUi(<SystemPage />);
    await screen.findByTestId('settings-effective');
    expect(screen.getByTestId('effective-wake').textContent).toBe('Bật: trợ lý');

    fireEvent.change(screen.getByLabelText('Bộ não trợ lý'), { target: { value: 'gemini' } });
    fireEvent.change(screen.getByLabelText('Tên gọi để đánh thức'), { target: { value: 'Bông, trợ lý' } });
    fireEvent.change(screen.getByLabelText('Giọng đọc'), { target: { value: 'Kore' } });
    fireEvent.change(screen.getByLabelText('Ngưỡng tin cậy nhận dạng (%)'), { target: { value: '70' } });
    expect(screen.getByTestId('settings-fallback').textContent).toContain('Dự phòng trên máy');
    fireEvent.click(screen.getByTestId('settings-save'));

    await screen.findByTestId('settings-saved');
    expect(sent).toEqual({ version: 0, provider: 'gemini', fallbackEnabled: false, wakeWordEnabled: true, wakeNames: ['Bông', 'trợ lý'], voice: 'Kore', asrMinConfidence: 0.7 });
    const patch = ctx.calls.find(c => c.init.method === 'PATCH')!;
    expect(new Headers(patch.init.headers).get('Idempotency-Key')).toBeTruthy();
    expect(screen.getByTestId('effective-wake').textContent).toBe('Bật: Bông, trợ lý');
    expect(screen.getByTestId('effective-provider-choice').textContent).toBe('Gemini (đám mây)');
    expect(screen.getByTestId('settings-provider').textContent).toBe('Không có');
    expect(screen.getByTestId('settings-reason').textContent).toContain('chưa có khóa');
    expect(screen.getByTestId('settings-effective').textContent).toContain('phiên bản 1');
  });

  it('a stale version (409) reloads the current values and says why', async () => {
    let gets = 0;
    const ctx = setup({ fetch: api({
      settings: () => jsonResponse(200, ++gets === 1 ? settings() : settings({ version: 4, saved: true, updatedAt: AT, values: { ...settings().values, wakeNames: ['Bông'] } })),
      patch: () => jsonResponse(409, { statusCode: 409, code: 'VERSION_CONFLICT', message: 'Cài đặt vừa được đổi ở nơi khác.', currentVersion: 4 }),
    }) });
    ctx.renderUi(<SystemPage />);
    await screen.findByTestId('settings-effective');
    fireEvent.click(screen.getByTestId('settings-save'));
    await waitFor(() => expect(screen.getByTestId('effective-wake').textContent).toBe('Bật: Bông'));
    expect(screen.getByRole('alert').textContent).toContain('sửa ở nơi khác');
    expect((screen.getByLabelText('Tên gọi để đánh thức') as HTMLInputElement).value).toBe('Bông');
  });

  it('explains a missing voice bridge and refuses bad input before sending', async () => {
    // The live numbers (every 5 s) win over the settings read when the page opened.
    const note = 'Cầu nối giọng nói không trả lời nên chưa tạo được giọng đọc trên máy.';
    const ctx = setup({ fetch: api({ metrics: () => jsonResponse(200, metrics({ assistant: { ...metrics().assistant, voiceNote: note } })) }) });
    ctx.renderUi(<SystemPage />);
    expect((await screen.findByTestId('voice-note')).textContent).toContain('chưa tạo được giọng đọc');
    fireEvent.change(screen.getByLabelText('Tên gọi để đánh thức'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('settings-save'));
    expect((await screen.findByRole('alert')).textContent).toBe('Cần ít nhất một tên gọi.');
    expect(ctx.calls.some(c => c.init.method === 'PATCH')).toBe(false);
  });

  it('has the forbidden and disconnected states', async () => {
    const forbidden = setup({ fetch: () => jsonResponse(403, { statusCode: 403, code: 'FORBIDDEN', message: 'no' }) });
    const view = forbidden.renderUi(<SystemPage />);
    expect(await screen.findByText('Cần đăng nhập')).toBeTruthy();
    view.unmount();
    const offline = setup({ fetch: () => { throw new TypeError('Failed to fetch'); } });
    offline.renderUi(<SystemPage />);
    expect(await screen.findByText('Mất kết nối máy chủ')).toBeTruthy();
  });
});
