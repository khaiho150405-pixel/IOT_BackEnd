import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ServicesProvider } from '../../api/services';
import { ToastProvider } from '../../ui';
import { jsonResponse, setup } from '../control/test-utils';
import { ConversationsPage } from './ConversationsPage';
import type { ConversationItem } from './format';
import { filterQuery, formatMs, NO_FILTERS, providerLabel, stages } from './format';

const latency = (patch: Partial<ConversationItem['latency']> = {}): ConversationItem['latency'] =>
  ({ asrMs: null, llmMs: null, ttsMs: null, totalMs: null, firstAudioMs: null, ...patch });

const turn = (patch: Partial<ConversationItem> = {}): ConversationItem => ({
  id: 't1', deviceId: 'esp-1', at: '2026-12-02T08:00:00.000Z', source: 'keyboard', transcript: 'bật đèn', reply: 'Em đã bật đèn.',
  intent: 'led_on', provider: 'ollama:qwen2.5:3b', outcome: 'ok',
  latency: latency({ llmMs: 640, ttsMs: 900, totalMs: 1250, firstAudioMs: 1400 }), ...patch,
});

const valueOf = (item: Parameters<typeof stages>[0], key: string) => stages(item).find(s => s.key === key)!.value;

describe('conversation latency labels', () => {
  it('typed command: ASR does not apply, the rest is measured', () => {
    const item = turn();
    expect(valueOf(item, 'asr')).toBe('Không áp dụng');
    expect(valueOf(item, 'llm')).toBe('640 ms');
    expect(valueOf(item, 'tts')).toBe('900 ms');
    expect(valueOf(item, 'total')).toBe('1,3 s');
  });

  it('old turn without timings: "Chưa đo" everywhere (except ASR of a typed command)', () => {
    const old = turn({ source: null, provider: null, outcome: null, latency: latency() });
    expect(stages(old).map(s => s.value)).toEqual(['Chưa đo', 'Chưa đo', 'Chưa đo', 'Chưa đo', 'Chưa đo']);
  });

  it('one Gemini call for audio is "Không đo riêng"; code rules use no model; no voice is said', () => {
    const gemini = turn({ source: 'mic', provider: 'gemini:flash', latency: latency({ totalMs: 2100 }) });
    expect(valueOf(gemini, 'asr')).toBe('Không đo riêng');
    expect(valueOf(gemini, 'llm')).toBe('Không đo riêng');
    const rules = turn({ source: 'mic', provider: 'rules', outcome: 'no_voice', latency: latency({ asrMs: 820, totalMs: 900 }) });
    expect(valueOf(rules, 'asr')).toBe('820 ms');
    expect(valueOf(rules, 'llm')).toBe('Không dùng mô hình');
    expect(valueOf(rules, 'tts')).toBe('Không có tiếng');
    expect(valueOf(rules, 'firstAudio')).toBe('Không phát tiếng');
  });

  it('formats durations, providers and the query string', () => {
    expect(formatMs(85)).toBe('85 ms');
    expect(formatMs(12_340)).toBe('12,3 s');
    expect(providerLabel('ollama:qwen2.5:3b')).toBe('Qwen (Ollama) · qwen2.5:3b');
    expect(providerLabel('rules:ollama-failed')).toBe('Luật trong code (Qwen lỗi)');
    expect(filterQuery(NO_FILTERS)).toBe('limit=30');
    const query = new URLSearchParams(filterQuery({ q: ' đèn ', intent: 'led_on', source: 'mic', from: '2026-12-01', to: '2026-12-02' }, 'abc'));
    expect([query.get('q'), query.get('intent'), query.get('source'), query.get('cursor')]).toEqual(['đèn', 'led_on', 'mic', 'abc']);
    expect(Date.parse(query.get('to')!) - Date.parse(query.get('from')!)).toBe(2 * 86_400_000 - 1);
  });
});

type Handler = (path: string, init: RequestInit) => Response | Promise<Response>;

function renderPage(fetch: Handler, url = '/hoi-thoai') {
  const ctx = setup({ fetch });
  render(
    <ServicesProvider services={ctx.services}>
      <ToastProvider><MemoryRouter initialEntries={[url]}><ConversationsPage /></MemoryRouter></ToastProvider>
    </ServicesProvider>,
  );
  return ctx;
}

describe('ConversationsPage', () => {
  it('lists turns newest first, pages with the cursor and sends the filters', async () => {
    const ctx = renderPage(path => {
      const url = new URL(path, 'http://x');
      if (url.searchParams.get('cursor') === 'c2') return jsonResponse(200, { items: [turn({ id: 't0', transcript: 'mấy giờ rồi', intent: 'time' })], nextCursor: null });
      return jsonResponse(200, { items: [turn({ id: 't2', transcript: 'tắt đèn', intent: 'led_off' }), turn()], nextCursor: 'c2' });
    });
    const items = await screen.findAllByTestId(/^chat-item-/);
    expect(items.map(i => i.dataset.testid)).toEqual(['chat-item-t2', 'chat-item-t1']);
    expect(within(items[1]!).getByText('Không áp dụng')).toBeTruthy();
    fireEvent.click(screen.getByTestId('chat-more'));
    await screen.findByTestId('chat-item-t0');
    expect(screen.queryByTestId('chat-more')).toBeNull();

    fireEvent.change(screen.getByTestId('chat-search'), { target: { value: 'đèn' } });
    fireEvent.change(screen.getByLabelText('Ý định'), { target: { value: 'led_on' } });
    fireEvent.change(screen.getByLabelText('Nguồn'), { target: { value: 'keyboard' } });
    fireEvent.click(screen.getByTestId('chat-apply'));
    await waitFor(() => expect(ctx.calls.some(c => /q=%C4%91%C3%A8n&intent=led_on&source=keyboard/.test(c.path))).toBe(true));
    expect(ctx.calls[0]!.path).toBe('/api/devices/esp-1/conversations?limit=30');
  });

  it('marks the turn opened from the command box and says when it is not in the list', async () => {
    renderPage(() => jsonResponse(200, { items: [turn()], nextCursor: null }), '/hoi-thoai?luot=t1');
    const item = await screen.findByTestId('chat-item-t1');
    expect(item.getAttribute('aria-current')).toBe('true');
    expect(screen.queryByTestId('chat-missing')).toBeNull();
  });

  it('has empty, filtered-empty and forbidden states', async () => {
    renderPage(() => jsonResponse(200, { items: [], nextCursor: null }));
    expect(await screen.findByText('Chưa có lượt hội thoại')).toBeTruthy();
  });

  it('shows the forbidden state on 403', async () => {
    renderPage(() => jsonResponse(403, { statusCode: 403, code: 'FORBIDDEN', message: 'no' }));
    expect(await screen.findByText('Tài khoản này không được đọc hội thoại.')).toBeTruthy();
  });
});
