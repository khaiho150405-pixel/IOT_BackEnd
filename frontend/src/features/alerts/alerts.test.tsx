import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ServicesProvider } from '../../api/services';
import { ToastProvider } from '../../ui';
import { jsonResponse, setup } from '../control/test-utils';
import { AlertsPage } from './AlertsPage';
import type { AlertItem, AlertsPage as Page } from './format';
import { closeText, durationText, limitsText, valueText } from './format';

const LIMITS = { enabled: true, temperatureHigh: 33, temperatureLow: 16, humidityHigh: 85, humidityLow: 30, holdSeconds: 60 };
const alert = (patch: Partial<AlertItem> = {}): AlertItem => ({
  id: 'a1', deviceId: 'esp-1', kind: 'temperature_high', state: 'open', message: 'Nhiệt độ cao', value: 34.5, threshold: 33,
  openedAt: '2026-12-02T08:00:00.000Z', closedAt: null, closeValue: null, closeReason: null, delivery: 'in_app',
  deliveredAt: '2026-12-02T08:00:00.000Z', ...patch,
});

describe('alert texts', () => {
  it('values, recovery, durations and limits in Vietnamese', () => {
    expect(valueText(alert())).toBe('34,5 °C (ngưỡng 33,0 °C)');
    expect(valueText(alert({ kind: 'offline', value: null, threshold: null }))).toBe('');
    expect(closeText(alert({ closeReason: 'recovered', closeValue: 32.4 }))).toBe('Đã phục hồi: trở lại trong ngưỡng, 32,4 °C');
    expect(closeText(alert({ kind: 'offline', closeReason: 'online', closeValue: null }))).toBe('Đã phục hồi: ESP32 kết nối lại');
    const t = Date.parse('2026-12-02T08:00:00.000Z');
    expect(durationText('2026-12-02T08:00:00.000Z', t + 45_000)).toBe('45 giây');
    expect(durationText('2026-12-02T08:00:00.000Z', t + 125 * 60_000)).toBe('2 giờ 5 phút');
    expect(limitsText(LIMITS)).toContain('nhiệt độ 16,0–33,0 °C, độ ẩm 30,0–85,0 %');
    expect(limitsText({ ...LIMITS, enabled: false })).toContain('đang tắt');
  });
});

type Handler = (path: string, init: RequestInit) => Response | Promise<Response>;

function renderPage(fetch: Handler) {
  const ctx = setup({ fetch });
  let emit: (event: { type: string; deviceId: string | null; eventId: string; at: string }) => void = () => {};
  (ctx.services.live as unknown as { onEvent: unknown }).onEvent = (handler: typeof emit) => { emit = handler; return () => {}; };
  render(
    <ServicesProvider services={ctx.services}>
      <ToastProvider><MemoryRouter><AlertsPage /></MemoryRouter></ToastProvider>
    </ServicesProvider>,
  );
  return { ...ctx, emit: (type: string) => act(() => emit({ type, deviceId: 'esp-1', eventId: 'e-1', at: new Date().toISOString() })) };
}

describe('AlertsPage', () => {
  it('shows what is happening now and the history, and reloads on a live alert event', async () => {
    let page: Page = { active: [], items: [alert({ id: 'old', state: 'closed', closedAt: '2026-12-02T08:05:00.000Z', closeReason: 'recovered', closeValue: 32.4 })],
      nextCursor: null, settings: LIMITS };
    const ctx = renderPage(() => jsonResponse(200, page));
    expect(await screen.findByTestId('alerts-none')).toBeTruthy();
    expect(screen.getByTestId('alert-item-old').textContent).toContain('Đã phục hồi: trở lại trong ngưỡng, 32,4 °C');

    page = { ...page, active: [alert({ id: 'new' })], items: [alert({ id: 'new' }), ...page.items] };
    ctx.emit('alert.opened');
    expect(await screen.findByTestId('alert-active-new')).toBeTruthy();
    expect(screen.getByText('Có cảnh báo mới.')).toBeTruthy();
    expect(ctx.calls.filter(c => c.path === '/api/devices/esp-1/alerts')).toHaveLength(2);
    ctx.emit('schedule.changed');
    expect(ctx.calls).toHaveLength(2);
  });

  it('pages the history with the cursor', async () => {
    const ctx = renderPage(path => path.includes('cursor=c2') ?
      jsonResponse(200, { active: [], items: [alert({ id: 'x2', state: 'closed', kind: 'offline', value: null, threshold: null, closeReason: 'online', closedAt: '2026-12-02T09:00:00.000Z' })], nextCursor: null, settings: LIMITS }) :
      jsonResponse(200, { active: [], items: [alert({ id: 'x1' })], nextCursor: 'c2', settings: LIMITS }));
    fireEvent.click(await screen.findByTestId('alerts-more'));
    expect(await screen.findByTestId('alert-item-x2')).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('alerts-more')).toBeNull());
    expect(ctx.calls.at(-1)!.path).toBe('/api/devices/esp-1/alerts?cursor=c2');
  });

  it('forbidden state on 403', async () => {
    renderPage(() => jsonResponse(403, { statusCode: 403, code: 'FORBIDDEN', message: 'no' }));
    expect(await screen.findByText('Tài khoản này không được xem cảnh báo.')).toBeTruthy();
  });
});
