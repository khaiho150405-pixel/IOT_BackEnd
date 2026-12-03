import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createHttp } from '../../api/http';
import { ServicesProvider } from '../../api/services';
import type { Services } from '../../api/services';
import { fakeSession, jsonResponse } from '../../api/testing';
import type { LiveEvent } from '../../api/types';
import { ToastProvider } from '../../ui';
import { LogsPage } from './LogsPage';
import type { LogItem } from './format';
import { NO_FILTERS, append, csvFileName, logsQuery, prepend, tabFromSlug } from './format';

const line = (patch: Partial<LogItem> = {}): LogItem => ({
  id: 'audit:1', tab: 'actions', at: '2026-12-03T08:00:00.000Z', level: 'info', source: 'web', message: 'Bật đèn', deviceId: 'esp-1',
  actor: 'chu', action: 'led:on', result: 'ok', detail: 'IP 192.168.1.5', ...patch,
});
const page = (items: LogItem[], patch: Record<string, unknown> = {}) => ({ items, nextCursor: null, followCursor: items.length ? `f-${items[0]!.id}` : null, more: false, ...patch });
const META = { tabs: { actions: ['web', 'app', 'voice', 'schedule'], device: ['connection', 'boot', 'ack'], system: ['backend', 'bridge'] },
  levels: ['info', 'warn', 'error'], maxLimit: 100, csvMaxRows: 5000, files: [{ name: 'voice-bridge.log', size: 2048, modifiedAt: '2026-12-03T08:00:00.000Z' }] };

type Handler = (url: URL) => Response | Promise<Response>;

function renderPage(handler: Handler, options: { role?: 'owner' | 'admin'; url?: string } = {}) {
  const calls: URL[] = [];
  const session = fakeSession({ signedIn: true });
  if (options.role === 'admin') session.set({ id: 'u2', username: 'ban', displayName: 'Bạn', role: 'admin', expiresAt: null });
  const fetchImpl = vi.fn(async (path: string) => {
    const url = new URL(path, 'http://x');
    calls.push(url);
    if (url.pathname === '/api/logs/meta') return jsonResponse(200, META);
    return handler(url);
  });
  const http = createHttp({ session, fetch: fetchImpl as never, canSend: () => true });
  const events = new Set<(event: LiveEvent) => void>();
  const resets = new Set<() => void>();
  const live = {
    getState: () => ({ server: 'online', devices: [], devicesAt: Date.now(), source: 'live' }), subscribe: () => () => {},
    start: vi.fn(), stop: vi.fn(),
    onEvent: (handler: (event: LiveEvent) => void) => { events.add(handler); return () => { events.delete(handler); }; },
    onReset: (handler: () => void) => { resets.add(handler); return () => { resets.delete(handler); }; },
  };
  const services = { session, http, live } as unknown as Services;
  const view = render(
    <ServicesProvider services={services}>
      <ToastProvider><MemoryRouter initialEntries={[options.url ?? '/nhat-ky']}><LogsPage /></MemoryRouter></ToastProvider>
    </ServicesProvider>,
  );
  const emit = (refId: string) => act(() => {
    for (const handler of [...events]) handler({ type: 'log.line', eventId: `e-${Math.random()}`, deviceId: null, at: new Date().toISOString(), refId });
  });
  const logCalls = () => calls.filter(url => url.pathname === '/api/logs');
  return { calls, logCalls, emit, events, view };
}

describe('logs format', () => {
  it('builds the query: tab, levels (all three = none), source, local days, text, cursor/newer, limit', () => {
    expect(logsQuery('actions', NO_FILTERS)).toBe('tab=actions&limit=50');
    const q = new URLSearchParams(logsQuery('device', { q: ' esp ', levels: ['warn', 'error'], source: 'boot', from: '2026-12-01', to: '2026-12-02' }, { cursor: 'c1' }));
    expect([q.get('tab'), q.get('level'), q.get('source'), q.get('q'), q.get('cursor')]).toEqual(['device', 'warn,error', 'boot', 'esp', 'c1']);
    expect(Date.parse(q.get('to')!) - Date.parse(q.get('from')!)).toBe(2 * 86_400_000 - 1);
    expect(logsQuery('system', { ...NO_FILTERS, levels: ['info', 'warn', 'error'] }, { newer: 'n1', limit: null })).toBe('tab=system&newer=n1');
  });

  it('merges pages without duplicates; tab from the URL; CSV name from the header', () => {
    const a = line({ id: 'a' }), b = line({ id: 'b' }), c = line({ id: 'c' });
    expect(prepend([b, c], [a, b]).map(i => i.id)).toEqual(['a', 'b', 'c']);
    expect(append([a, b], [b, c]).map(i => i.id)).toEqual(['a', 'b', 'c']);
    expect([tabFromSlug('thiet-bi'), tabFromSlug('he-thong'), tabFromSlug('xyz'), tabFromSlug(null)]).toEqual(['device', 'system', 'actions', 'actions']);
    expect(csvFileName('attachment; filename="nhat-ky-device-2026-12-03.csv"', 'device')).toBe('nhat-ky-device-2026-12-03.csv');
    expect(csvFileName(null, 'system')).toBe('nhat-ky-system.csv');
  });
});

describe('LogsPage', () => {
  it('lists lines with level and source, sends filters and search, pages with the cursor and switches tabs', async () => {
    const ctx = renderPage(url => {
      if (url.searchParams.get('cursor') === 'c2') return jsonResponse(200, page([line({ id: 'audit:0', message: 'Đăng nhập', action: 'auth:login' })]));
      if (url.searchParams.get('tab') === 'device') return jsonResponse(200, page([line({ id: 'boot:1', tab: 'device', level: 'error', source: 'boot', message: 'ESP32 khởi động lại: Sụt nguồn (brownout)', actor: null, result: '9' })]));
      return jsonResponse(200, page([line({ id: 'audit:2', level: 'warn', result: 'denied', message: 'Đăng nhập' }), line()], { nextCursor: 'c2' }));
    });
    const rows = await screen.findAllByTestId('log-row');
    expect(rows.map(r => r.dataset.id)).toEqual(['audit:2', 'audit:1']);
    expect(within(rows[0]!).getByTestId('log-level').textContent).toBe('Cảnh báo');
    expect(within(rows[0]!).getByText(/Bị từ chối/)).toBeTruthy();
    expect(within(rows[1]!).getByTestId('log-source').textContent).toBe('Web');
    fireEvent.click(screen.getByTestId('log-more'));
    await waitFor(() => expect(screen.getAllByTestId('log-row')).toHaveLength(3));

    // Phone layout (no matchMedia in jsdom): levels, source and days are in the sheet "Bộ lọc".
    expect(screen.queryByTestId('log-level-error')).toBeNull();
    fireEvent.click(screen.getByTestId('log-filters'));
    expect(screen.getByRole('dialog', { name: 'Bộ lọc' })).toBeTruthy();
    fireEvent.click(screen.getByTestId('log-level-error'));
    await waitFor(() => expect(ctx.logCalls().some(u => u.searchParams.get('level') === 'error')).toBe(true));
    fireEvent.change(screen.getByTestId('log-source-filter'), { target: { value: 'schedule' } });
    await waitFor(() => expect(ctx.logCalls().some(u => u.searchParams.get('source') === 'schedule' && u.searchParams.get('level') === 'error')).toBe(true));
    expect(screen.getByTestId('log-filters').textContent).toBe('Bộ lọc (2)');
    fireEvent.click(screen.getByTestId('log-filters-done'));
    expect(screen.queryByRole('dialog', { name: 'Bộ lọc' })).toBeNull();
    fireEvent.change(screen.getByTestId('log-search'), { target: { value: 'đèn' } });
    fireEvent.click(screen.getByTestId('log-apply'));
    await waitFor(() => expect(ctx.logCalls().some(u => u.searchParams.get('q') === 'đèn')).toBe(true));
    fireEvent.click(screen.getByTestId('log-filters'));
    expect(screen.getByTestId('log-level-error').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('log-filters-done'));

    fireEvent.click(screen.getByTestId('log-tab-thiet-bi'));
    const device = await screen.findByText('ESP32 khởi động lại: Sụt nguồn (brownout)');
    expect(device).toBeTruthy();
    expect(screen.getByTestId('log-tab-thiet-bi').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('log-filters').textContent).toBe('Bộ lọc');
    fireEvent.click(screen.getByTestId('log-filters'));
    expect(screen.getByTestId('log-level-error').getAttribute('aria-pressed')).toBe('false');
    const last = ctx.logCalls().at(-1)!;
    expect([last.searchParams.get('tab'), last.searchParams.get('level'), last.searchParams.get('q')]).toEqual(['device', null, null]);
  });

  it('live follow: a log.line notice of this tab fetches newer lines and puts them on top, marked new', async () => {
    const ctx = renderPage(url => {
      const newer = url.searchParams.get('newer');
      if (newer === 'f-audit:1') return jsonResponse(200, page([line({ id: 'audit:9', message: 'Phát nhạc' })]));
      if (newer) return jsonResponse(200, page([], { followCursor: newer }));
      return jsonResponse(200, page([line()]));
    });
    await screen.findAllByTestId('log-row');
    ctx.emit('actions');
    expect(ctx.logCalls().some(u => u.searchParams.has('newer'))).toBe(false);   // follow is off
    fireEvent.click(screen.getByTestId('log-filters'));
    fireEvent.click(screen.getByTestId('log-follow'));
    expect(screen.getByTestId('log-following').textContent).toContain('Đang theo dõi');
    await waitFor(() => expect(screen.getAllByTestId('log-row').map(r => r.dataset.id)).toEqual(['audit:9', 'audit:1']));
    expect(screen.getAllByTestId('log-row')[0]!.dataset.fresh).toBe('true');
    const before = ctx.logCalls().length;
    ctx.emit('system');   // another tab: ignored
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(ctx.logCalls().length).toBe(before);
    ctx.emit('actions');
    await waitFor(() => expect(ctx.logCalls().length).toBe(before + 1));
    expect(ctx.logCalls().at(-1)!.searchParams.get('newer')).toBe('f-audit:9');
    fireEvent.click(screen.getByTestId('log-follow'));
    expect(screen.queryByTestId('log-following')).toBeNull();
    expect(ctx.events.size).toBe(0);
  });

  it('system tab: private conversation lines are marked; a log file can be read instead of the buffer', async () => {
    renderPage(url => {
      if (url.pathname.startsWith('/api/logs/files/')) return jsonResponse(200, { name: 'voice-bridge.log', items: [line({ id: 'file:3', tab: 'system', source: 'bridge', message: 'ERROR tts down', level: 'error', actor: null, deviceId: null, result: null, detail: null })], nextCursor: null, truncated: false });
      return jsonResponse(200, page([line({ id: 'sys:1', tab: 'system', source: 'voice', message: '[AI Decision] Transcript: "bật đèn"', private: true, actor: null, result: null, detail: null })]));
    }, { url: '/nhat-ky?tab=he-thong' });
    const row = await screen.findByTestId('log-row');
    expect(within(row).getByText('Hội thoại, chỉ chủ xem')).toBeTruthy();
    fireEvent.click(screen.getByTestId('log-filters'));
    await waitFor(() => expect(screen.getByRole('option', { name: /voice-bridge\.log/ })).toBeTruthy());
    fireEvent.change(screen.getByTestId('log-file'), { target: { value: 'voice-bridge.log' } });
    expect(await screen.findByText('ERROR tts down')).toBeTruthy();
    expect(screen.queryByTestId('log-follow')).toBeNull();
    expect(screen.queryByTestId('log-csv')).toBeNull();
  });

  it('desktop (≥ 1024 px): a table with sticky header; codes in Vietnamese, unknown ones "Khác"; a row opens the detail sheet', async () => {
    const matchMedia = vi.fn((query: string) => ({ matches: query === '(min-width: 64rem)', media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    vi.stubGlobal('matchMedia', matchMedia);
    try {
      renderPage(() => jsonResponse(200, page([
        line({ id: 'audit:3', source: 'system', actor: 'Hệ thống', action: 'alert:humidity_high', message: 'alert:humidity_high', level: 'warn', result: 'ok', detail: 'Độ ẩm cao: 86 %' }),
        line({ id: 'audit:2', action: 'robot:dance', message: 'robot:dance', detail: null }),
        line(),
      ])));
      const rows = await screen.findAllByTestId('log-row');
      expect(rows.map(r => r.tagName)).toEqual(['TR', 'TR', 'TR']);
      expect(screen.getByRole('table', { name: /mới nhất trước/ })).toBeTruthy();
      expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual(['Thời gian', 'Mức', 'Nguồn', 'Nội dung', 'Thiết bị', 'Kết quả']);
      expect(within(rows[0]!).getByTestId('log-message').textContent).toBe('Cảnh báo độ ẩm caoĐộ ẩm cao: 86 %');
      expect(within(rows[1]!).getByTestId('log-other').textContent).toBe('Khác');
      expect(within(rows[1]!).getByTestId('log-message').textContent).toBe('Khácrobot:dance');
      expect(within(rows[2]!).getByText('Thành công')).toBeTruthy();
      expect(document.body.textContent).not.toMatch(/alert:/);
      // One row of filters, no "Bộ lọc" sheet.
      expect(screen.queryByTestId('log-filters')).toBeNull();
      for (const id of ['log-search', 'log-level-info', 'log-source-filter', 'log-follow', 'log-csv']) expect(screen.getByTestId(id)).toBeTruthy();
      expect(screen.getByTestId('log-level-warn').getAttribute('aria-label')).toBe('Cảnh báo');

      fireEvent.click(rows[0]!);
      const sheet = await screen.findByRole('dialog', { name: 'Chi tiết dòng nhật ký' });
      expect(within(sheet).getByText('Hành động').nextSibling?.textContent).toBe('Cảnh báo độ ẩm cao');
      expect(within(sheet).getByText('Độ ẩm cao: 86 %')).toBeTruthy();
      fireEvent.click(within(sheet).getByRole('button', { name: 'Đóng' }));
      expect(screen.queryByRole('dialog', { name: 'Chi tiết dòng nhật ký' })).toBeNull();
      fireEvent.click(within(rows[1]!).getByTestId('log-open'));
      expect(within(await screen.findByTestId('log-detail')).getByText('Khác')).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('owner only: another account sees the forbidden state and nothing is fetched', async () => {
    const ctx = renderPage(() => jsonResponse(200, page([line()])), { role: 'admin' });
    expect(await screen.findByText('Chỉ chủ xem được Nhật ký')).toBeTruthy();
    expect(ctx.logCalls()).toHaveLength(0);
  });

  it('empty, forbidden (401/403) and disconnected states', async () => {
    const empty = renderPage(() => jsonResponse(200, page([])));
    expect(await screen.findByText('Chưa có dòng nhật ký')).toBeTruthy();
    empty.view.unmount();
    const forbidden = renderPage(() => jsonResponse(403, { statusCode: 403, code: 'FORBIDDEN', message: 'no' }));
    expect(await screen.findByText('Phiên đăng nhập không có quyền đọc nhật ký.')).toBeTruthy();
    forbidden.view.unmount();
    renderPage(() => { throw new TypeError('offline'); });
    expect(await screen.findByText('Mất kết nối máy chủ')).toBeTruthy();
  });
});
