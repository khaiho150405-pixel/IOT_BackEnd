import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { device, jsonResponse, setup } from '../control/test-utils';
import { SchedulesPage } from './SchedulesPage';
import { daysText, defaultDate, formatWhen, nextRun, remaining } from './time';

const at = (local: string) => Date.parse(`${local}+07:00`);

describe('time: previews in Asia/Ho_Chi_Minh', () => {
  it('computes the next run like the backend: weekdays, midnight, once', () => {
    expect(nextRun({ time: '07:30', days: [1, 3], date: null }, at('2027-01-04T07:30:00'))).toBe(at('2027-01-06T07:30:00'));
    expect(nextRun({ time: '00:00', days: [0], date: null }, at('2027-01-09T23:59:00'))).toBe(at('2027-01-10T00:00:00'));
    expect(nextRun({ time: '22:00', days: [], date: '2027-01-04' }, at('2027-01-04T22:30:00'))).toBeNull();
    expect(defaultDate('06:00', at('2027-01-04T21:00:00'))).toBe('2027-01-05');
  });

  it('formats in the room time zone and says the repeat in words', () => {
    expect(formatWhen(at('2027-01-04T07:00:00'))).toMatch(/07:00/);
    expect(formatWhen(at('2027-01-04T07:00:00'))).toMatch(/Thứ Hai/);
    expect(daysText([1, 3, 5], null)).toBe('Thứ Hai, Thứ Tư, Thứ Sáu');
    expect(daysText([0, 1, 2, 3, 4, 5, 6], null)).toBe('Hằng ngày');
    expect(daysText([], '2027-01-04')).toBe('Một lần, ngày 04/01/2027');
    expect(remaining(65_000, 0)).toBe('1 phút 05 giây');
  });
});

const schedule = (patch: Record<string, unknown> = {}) => ({
  id: 's1', deviceId: 'esp-1', time: '07:00', days: [1], date: null, action: 'led_on', enabled: true, version: 3,
  timezone: 'Asia/Ho_Chi_Minh', nextRunAt: '2027-01-11T00:00:00.000Z', lastRunAt: '2027-01-04T00:00:00.000Z',
  lastResult: 'missed', lastDetail: 'Bỏ lỡ: máy chủ không chạy lúc đến hạn.', ...patch,
});

function backend(overrides: { schedules?: unknown[]; timers?: unknown[] } = {}) {
  const seen: Array<{ method: string; path: string; body: unknown; key: string | null }> = [];
  const fetch = (path: string, init: RequestInit) => {
    const method = init.method ?? 'GET';
    const headers = new Headers(init.headers);
    seen.push({ method, path, body: init.body ? JSON.parse(String(init.body)) : undefined, key: headers.get('Idempotency-Key') });
    if (method === 'GET' && path.endsWith('/schedules'))
      return jsonResponse(200, { now: new Date().toISOString(), timezone: 'Asia/Ho_Chi_Minh', schedules: overrides.schedules ?? [schedule()], runs: [] });
    if (method === 'GET' && path.endsWith('/timers'))
      return jsonResponse(200, { now: new Date().toISOString(), timers: overrides.timers ?? [] });
    return jsonResponse(method === 'POST' ? 201 : 200, { ok: true });
  };
  return { seen, fetch };
}

describe('SchedulesPage', () => {
  it('shows the last result with its reason, the next run and the time zone before saving', async () => {
    const api = backend();
    const ui = setup({ fetch: api.fetch });
    ui.renderUi(<SchedulesPage />);
    expect(await screen.findByTestId('schedule-result-s1')).toHaveTextContent('Bỏ lỡ');
    expect(screen.getByTestId('schedule-detail-s1')).toHaveTextContent('máy chủ không chạy');
    expect(screen.getByText(/Lần chạy kế:/)).toHaveTextContent(/Thứ Hai/);
    const preview = screen.getByTestId('schedule-preview');
    expect(preview).toHaveTextContent('Sẽ bật đèn lúc');
    expect(preview).toHaveTextContent('Asia/Ho_Chi_Minh');
  });

  it('saves a weekday schedule once with an Idempotency-Key and the chosen days', async () => {
    const api = backend({ schedules: [] });
    const ui = setup({ fetch: api.fetch });
    ui.renderUi(<SchedulesPage />);
    const user = userEvent.setup();
    await screen.findByTestId('schedules-empty');
    await user.selectOptions(screen.getByLabelText('Hành động'), 'led_off');
    await user.click(screen.getByRole('button', { name: 'Lặp theo thứ' }));
    await user.click(screen.getByRole('button', { name: 'Thứ Hai' })); // was on: off now
    await user.click(screen.getByRole('button', { name: 'Chủ nhật' }));
    expect(screen.getByTestId('schedule-preview')).toHaveTextContent('Sẽ tắt đèn lúc');
    await user.dblClick(screen.getByTestId('schedule-save'));
    await waitFor(() => expect(screen.getByTestId('schedule-save-state')).toHaveAttribute('data-state', 'confirmed'));
    // However fast the reply, a second click of the same draft carries the same key (the server replays it).
    const posts = api.seen.filter(call => call.method === 'POST');
    expect(new Set(posts.map(post => post.key)).size).toBe(1);
    expect(posts[0]?.body).toEqual({ action: 'led_off', time: '18:30', days: [2, 3, 4, 5, 0], date: null });
    expect(posts[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('pauses with the version it read and cancels a timer by id', async () => {
    const api = backend({ timers: [{ id: 't9', kind: 'timer', label: 'tắt bếp', dueAt: new Date(Date.now() + 300_000).toISOString(), durationMs: 600_000, phase: null }] });
    const ui = setup({ fetch: api.fetch });
    ui.renderUi(<SchedulesPage />);
    const user = userEvent.setup();
    const item = await screen.findByTestId('schedule-s1');
    await user.click(within(item).getByRole('button', { name: /Tạm dừng/ }));
    await waitFor(() => expect(api.seen.some(call => call.method === 'PATCH')).toBe(true));
    expect(api.seen.find(call => call.method === 'PATCH')).toMatchObject({ path: '/api/devices/esp-1/schedules/s1', body: { version: 3, enabled: false } });
    expect(screen.getByTestId('timer-t9')).toHaveTextContent('tắt bếp');
    await user.click(screen.getByTestId('timer-cancel-t9'));
    await waitFor(() => expect(api.seen.some(call => call.method === 'DELETE')).toBe(true));
    expect(api.seen.find(call => call.method === 'DELETE')?.path).toBe('/api/devices/esp-1/timers/t9');
  });

  it('without the server keeps the last lists, says so and locks changes; a read-only account cannot change', async () => {
    const api = backend();
    const ui = setup({ fetch: api.fetch });
    ui.renderUi(<SchedulesPage />);
    await screen.findByTestId('schedule-s1');
    ui.setLive({ server: 'offline' });
    expect(await screen.findByTestId('schedules-stale')).toHaveTextContent('Mất kết nối máy chủ');
    expect(screen.getByTestId('schedule-save')).toBeDisabled();
    expect(screen.getByTestId('timer-save')).toBeDisabled();

    const viewer = setup({ fetch: backend().fetch, live: { devices: [device({ canControl: false })] } });
    viewer.renderUi(<SchedulesPage />);
    expect(await screen.findByText(/chỉ được xem, không có quyền đặt hẹn/)).toBeInTheDocument();
  });
});
