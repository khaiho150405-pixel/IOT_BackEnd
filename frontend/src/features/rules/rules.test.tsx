import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { AlertsPage } from '../alerts/AlertsPage';
import { device, jsonResponse, setup } from '../control/test-utils';
import type { Rule, RuleRun } from './data';
import { actionProblem, conditionProblem, ruleSentence } from './describe';
import { RulesPage } from './RulesPage';

const LIMITS = { maxRules: 20, defaultCooldownSeconds: 300, defaultMaxPerHour: 6 };
const rule = (patch: Partial<Rule> = {}): Rule => ({
  id: 'r1', deviceId: 'esp-1', name: 'Độ ẩm', enabled: true,
  condition: { type: 'sensor', quantity: 'humidity', operator: '>', threshold: 85, holdSeconds: 60 }, action: { type: 'led', enabled: true },
  summary: 'Nếu độ ẩm > 85 % liên tục 60 giây thì bật đèn', cooldownSeconds: 300, maxPerHour: 6, version: 1,
  lastRunAt: null, lastResult: null, lastDetail: null, ...patch,
});
const run = (patch: Partial<RuleRun> = {}): RuleRun => ({
  id: 'r1@sensor:x', ruleId: 'r1', trigger: 'Độ ẩm 90 % > 85 % liên tục 60 giây', triggeredAt: '2026-12-03T01:00:00.000Z',
  finishedAt: '2026-12-03T01:00:01.000Z', result: 'ok', detail: 'Đã bật đèn, ESP32 đã xác nhận.', ledConfirmed: true, ...patch,
});

describe('rule texts', () => {
  it('preview sentence for the 3 condition kinds and 3 action kinds, and client-side problems', () => {
    expect(ruleSentence({ type: 'sensor', quantity: 'humidity', operator: '>', threshold: 85, holdSeconds: 60 }, { type: 'led', enabled: true }))
      .toBe('Nếu độ ẩm vượt 85 % liên tục 60 giây thì bật đèn.');
    expect(ruleSentence({ type: 'time', time: '22:00', days: [3, 1] }, { type: 'speak', text: ' Đi ngủ ' })).toBe('Nếu đến 22:00 (T2, T4) thì ESP32 nói "Đi ngủ".');
    expect(ruleSentence({ type: 'presence', to: 'offline' }, { type: 'notify', message: 'Mất mạng' })).toBe('Nếu ESP32 mất kết nối thì gửi thông báo "Mất mạng".');
    expect(conditionProblem({ type: 'sensor', quantity: 'temperature', operator: '<', threshold: 90, holdSeconds: 0 })).toBe('Ngưỡng phải từ -40 đến 80.');
    expect(actionProblem({ type: 'notify', message: '  ' })).toBe('Nhập nội dung thông báo.');
  });
});

function renderRules(handler: (path: string, init: RequestInit) => Response, canControl = true) {
  const ctx = setup({ fetch: handler, live: { devices: [device({ canControl })] } });
  ctx.renderUi(<RulesPage />);
  return ctx;
}

describe('RulesPage', () => {
  it('sample rule: three steps to the preview, then saves with an Idempotency-Key', async () => {
    let rules: Rule[] = [];
    const ctx = renderRules((_path, init) => {
      if (init.method === 'POST') { rules = [rule()]; return jsonResponse(201, rules[0]); }
      return jsonResponse(200, { now: new Date().toISOString(), rules, runs: [], limits: LIMITS });
    });
    expect(await screen.findByTestId('rules-empty')).toBeTruthy();
    expect(screen.getByText('1. Chọn điều kiện').getAttribute('aria-current')).toBe('step');
    fireEvent.click(screen.getByTestId('rule-sample'));
    expect(screen.getByText('3. Xem trước').getAttribute('aria-current')).toBe('step');
    expect(screen.getByTestId('rule-preview').textContent).toContain('Nếu độ ẩm vượt 85 % liên tục 60 giây thì bật đèn.');
    fireEvent.click(screen.getByTestId('rule-save'));
    expect(await screen.findByTestId('rule-r1')).toBeTruthy();
    const post = ctx.calls.find(c => c.init.method === 'POST')!;
    expect(post.path).toBe('/api/devices/esp-1/rules');
    expect(JSON.parse(String(post.init.body))).toEqual({
      condition: { type: 'sensor', quantity: 'humidity', operator: '>', threshold: 85, holdSeconds: 60 }, action: { type: 'led', enabled: true }, cooldownSeconds: 300,
    });
    expect(new Headers(post.init.headers).get('Idempotency-Key')).toBeTruthy();
  });

  it('time → notify built step by step; Tiếp is blocked while the step has a problem', async () => {
    const ctx = renderRules((_path, init) => init.method === 'POST' ? jsonResponse(201, rule({ id: 'r2' }))
      : jsonResponse(200, { now: new Date().toISOString(), rules: [], runs: [], limits: LIMITS }));
    await screen.findByTestId('rules-empty');
    fireEvent.click(screen.getByTestId('rule-condition-time'));
    fireEvent.change(screen.getByLabelText('Giờ (giờ Việt Nam)'), { target: { value: '07:30' } });
    fireEvent.click(screen.getByLabelText('Thứ Hai'));
    fireEvent.click(screen.getByTestId('rule-next'));
    expect(screen.getByText('2. Chọn hành động').getAttribute('aria-current')).toBe('step');
    fireEvent.click(screen.getByTestId('rule-action-notify'));
    expect((screen.getByTestId('rule-next') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Nội dung thông báo'), { target: { value: 'Dậy thôi' } });
    fireEvent.click(screen.getByTestId('rule-next'));
    expect(screen.getByTestId('rule-preview').textContent).toContain('Nếu đến 07:30 (T2) thì gửi thông báo "Dậy thôi".');
    fireEvent.click(screen.getByTestId('rule-save'));
    await waitFor(() => expect(ctx.calls.some(c => c.init.method === 'POST')).toBe(true));
    const body = JSON.parse(String(ctx.calls.find(c => c.init.method === 'POST')!.init.body));
    expect(body.condition).toEqual({ type: 'time', time: '07:30', days: [1] });
    expect(body.action).toEqual({ type: 'notify', message: 'Dậy thôi' });
  });

  it('result lines: ok with the LED confirmed, unconfirmed, failed and skipped with the reason', async () => {
    const rules = [
      rule({ lastResult: 'ok', lastRunAt: '2026-12-03T01:00:00.000Z', lastDetail: 'Đã bật đèn, ESP32 đã xác nhận.' }),
      rule({ id: 'r3', summary: 'Nếu ESP32 mất kết nối thì bật đèn', lastResult: 'failed', lastRunAt: '2026-12-03T01:01:00.000Z', lastDetail: 'Thất bại: ESP32 offline, không bật được đèn.' }),
      rule({ id: 'r4', summary: 'Nếu ESP32 kết nối lại thì gửi thông báo', lastResult: 'skipped', lastRunAt: '2026-12-03T01:02:00.000Z', lastDetail: 'Bỏ qua: còn trong thời gian chờ 300 giây sau lần chạy trước.' }),
    ];
    const runs = [run(), run({ id: 'x', ruleId: 'r3', result: 'failed', ledConfirmed: false, detail: 'Thất bại: ESP32 offline, không bật được đèn.' }),
      run({ id: 'y', ruleId: 'r4', result: 'skipped', ledConfirmed: null, detail: 'Bỏ qua: còn trong thời gian chờ 300 giây sau lần chạy trước.' }),
      run({ id: 'z', result: 'unconfirmed', ledConfirmed: false, detail: 'Đã gửi lệnh bật đèn nhưng ESP32 chưa xác nhận; không gửi lại.' })];
    renderRules(() => jsonResponse(200, { now: new Date().toISOString(), rules, runs, limits: LIMITS }));
    expect((await screen.findByTestId('rule-result-r1')).textContent).toContain('Đã chạy');
    expect(screen.getByTestId('rule-result-line-r1').textContent).toContain('Đèn: ESP32 đã xác nhận.');
    expect(screen.getByTestId('rule-result-r3').textContent).toContain('Lỗi');
    expect(screen.getByTestId('rule-result-line-r3').textContent).toContain('Đèn: chưa được ESP32 xác nhận.');
    expect(screen.getByTestId('rule-result-r4').textContent).toContain('Bỏ qua');
    expect(screen.getByTestId('rule-result-line-r4').textContent).toContain('thời gian chờ');
    expect(screen.getByTestId('rule-runs').textContent).toContain('Chưa xác nhận');
  });

  it('view-only account sees the rules but not the wizard; 403 shows the forbidden state', async () => {
    renderRules(() => jsonResponse(200, { now: new Date().toISOString(), rules: [rule()], runs: [], limits: LIMITS }), false);
    expect(await screen.findByTestId('rule-r1')).toBeTruthy();
    expect(screen.queryByTestId('rule-sample')).toBeNull();
    expect(screen.getByText('Tài khoản này chỉ được xem, không có quyền thêm hay sửa luật.')).toBeTruthy();
  });

  it('403 → forbidden', async () => {
    renderRules(() => jsonResponse(403, { statusCode: 403, code: 'FORBIDDEN', message: 'no' }));
    expect(await screen.findByText('Tài khoản này không xem được luật của thiết bị.')).toBeTruthy();
  });
});

describe('notices from rules in the alert box (CB, kind "rule")', () => {
  it('shows the label "Thông báo từ luật" with the message', async () => {
    const ctx = setup({ fetch: () => jsonResponse(200, {
      active: [], nextCursor: null, settings: { enabled: true, temperatureHigh: 33, temperatureLow: 16, humidityHigh: 85, humidityLow: 30, holdSeconds: 60 },
      items: [{ id: 'n1', deviceId: 'esp-1', kind: 'rule', state: 'closed', message: 'Phòng ẩm quá', value: null, threshold: null,
        openedAt: '2026-12-03T01:00:00.000Z', closedAt: '2026-12-03T01:00:00.000Z', closeValue: null, closeReason: null,
        delivery: 'in_app', deliveredAt: '2026-12-03T01:00:00.000Z' }],
    }) });
    ctx.renderUi(<AlertsPage />);
    const item = await screen.findByTestId('alert-item-n1');
    expect(item.textContent).toContain('Thông báo từ luật');
    expect(item.textContent).toContain('Phòng ẩm quá');
    expect(item.textContent).toContain('Đã ghi vào hộp cảnh báo trong ứng dụng.');
  });
});
