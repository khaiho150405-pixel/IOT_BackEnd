import { expect, OWNER, test } from './fixtures/test';
import type { APIRequestContext, Page } from '@playwright/test';
import type { Sim } from './support/sim';
import { bigEnoughTargets, noHorizontalScroll } from './support/layout';

/**
 * LU: if–then rules run by the backend. Sensor series and the ESP32 link come from the simulated
 * board, time from the backend's e2e clock (POST /__test/clock). Each test starts with no rules.
 */
async function clock(body: { at?: string; reset?: true }) {
  const response = await fetch(`${process.env.E2E_BASE_URL}/__test/clock`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  expect(response.ok, 'e2e clock').toBe(true);
}

/** Owner API on the rules of the simulated board (setup and cleanup; the UI is tested separately). */
async function rulesApi(request: APIRequestContext, sim: Sim) {
  const login = await request.post('/api/auth/login', { data: OWNER });
  const { accessToken } = await login.json();
  const deviceId = (await sim.info()).deviceId!;
  const base = `/api/devices/${encodeURIComponent(deviceId)}/rules`;
  const headers = () => ({ Authorization: `Bearer ${accessToken}`, 'Idempotency-Key': crypto.randomUUID() });
  return {
    async clear() {
      const { rules } = await (await request.get(base, { headers: headers() })).json();
      for (const rule of rules) expect((await request.delete(`${base}/${rule.id}`, { headers: headers() })).ok()).toBe(true);
    },
    async create(body: unknown) {
      const response = await request.post(base, { headers: headers(), data: body });
      expect(response.ok(), await response.text()).toBe(true);
      return (await response.json()) as { id: string };
    },
  };
}

async function openRules(page: Page, openGuest: () => Promise<void>, signIn: () => Promise<void>) {
  await openGuest();
  await signIn();
  await page.goto('/app/luat');
  await expect(page.getByRole('heading', { name: 'Luật tự động (nếu – thì)' })).toBeVisible();
}

async function checkLayout(page: Page) {
  await noHorizontalScroll(page);
  await bigEnoughTargets(page);
  const main = page.locator('#main');
  await expect(main.locator('[style]')).toHaveCount(0);
  const overflowing = await main.locator('[data-slot="card"]').evaluateAll(elements =>
    elements.filter(element => element.scrollWidth > element.clientWidth).map(element => element.getAttribute('aria-labelledby')),
  );
  expect(overflowing, 'cards should contain their content').toEqual([]);
}

// Leave no rule behind: later specs reconnect the board and move the sensor.
test.afterEach(async ({ page, sim }) => {
  await clock({ reset: true });
  await (await rulesApi(page.request, sim)).clear();
});

test.describe('luật tự động', () => {
  test('khách thấy yêu cầu đăng nhập', async ({ page, openGuest }) => {
    await openGuest('/app/luat');
    await expect(page.getByText('Cần đăng nhập')).toBeVisible();
  });

  test('mẫu qua 3 bước: độ ẩm vượt ngưỡng đủ lâu thì bật đèn (ESP32 xác nhận), chỉ chạy 1 lần mỗi đợt', async ({ page, sim, openGuest, signIn, shot, expectNoSeriousA11y }) => {
    test.setTimeout(60_000);
    const api = await rulesApi(page.request, sim);
    await api.clear();
    await sim.ack('ok');
    await openRules(page, openGuest, signIn);
    await expect(page.getByTestId('rules-empty')).toBeVisible();
    await checkLayout(page);
    await page.getByTestId('rule-condition-sensor').press('ArrowDown');
    await expect(page.getByTestId('rule-condition-time')).toBeFocused();
    await expect(page.getByTestId('rule-condition-time')).toHaveAttribute('aria-checked', 'true');
    await checkLayout(page);

    await page.getByTestId('rule-sample').click();
    await expect(page.getByText('3. Xem trước')).toHaveAttribute('aria-current', 'step');
    await expect(page.getByTestId('rule-preview')).toContainText('Nếu độ ẩm vượt 85 % liên tục 60 giây thì bật đèn.');
    // Shorter hold for the test: back to step 1, change it, then forward again.
    await page.getByRole('button', { name: 'Quay lại' }).click();
    await page.getByRole('button', { name: 'Quay lại' }).click();
    await page.getByLabel('Giữ liên tục (giây)').fill('3');
    await page.getByTestId('rule-next').click();
    await expect(page.getByTestId('rule-action-led')).toHaveAttribute('aria-checked', 'true');
    await checkLayout(page);
    await page.getByTestId('rule-next').click();
    await expect(page.getByTestId('rule-preview')).toContainText('Nếu độ ẩm vượt 85 % liên tục 3 giây thì bật đèn.');
    await checkLayout(page);
    await page.getByTestId('rule-save').click();
    const item = page.locator('[data-testid^="rule-result-line-"]').first();
    await expect(item).toContainText('Chưa chạy lần nào.');

    // Sensor series: 90 % for long enough → one run, LED on with ACK; staying high does not run again.
    await sim.sensor(27, 90);
    await expect(item).toContainText('Đã chạy', { timeout: 20_000 });
    await expect(item).toContainText('Đèn: ESP32 đã xác nhận.');
    expect((await sim.info()).ledEnabled).toBe(true);
    await page.waitForTimeout(5_000);
    await expect(page.getByTestId('rule-runs').locator('li')).toHaveCount(1);

    const toggle = page.getByRole('switch', { name: /Nếu độ ẩm/ });
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await toggle.press('Space');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await checkLayout(page);
    await expectNoSeriousA11y('luật');
    await shot('luat');
    await sim.sensor(27.4, 61);
  });

  test('ngắt ESP32 → thông báo vào hộp Cảnh báo ("Thông báo từ luật"); đèn khi offline ghi lỗi', async ({ page, sim, openGuest, signIn }) => {
    test.setTimeout(60_000);
    const api = await rulesApi(page.request, sim);
    await api.clear();
    await api.create({ condition: { type: 'presence', to: 'offline' }, action: { type: 'notify', message: 'ESP32 phòng ngủ mất kết nối (luật)' } });
    await api.create({ condition: { type: 'presence', to: 'offline' }, action: { type: 'led', enabled: true } });
    await openRules(page, openGuest, signIn);

    await sim.setDevice(false);
    const runs = page.getByTestId('rule-runs');
    await expect(runs.locator('li')).toHaveCount(2, { timeout: 15_000 });
    await expect(runs).toContainText('Đã gửi thông báo vào hộp Cảnh báo.');
    await expect(runs).toContainText('Thất bại: ESP32 offline');
    await expect(runs).toContainText('Đèn: chưa được ESP32 xác nhận.');
    await sim.setDevice(true);

    await page.goto('/app/canh-bao');
    const notice = page.locator('[data-testid^="alert-item-"][data-kind="rule"]').filter({ hasText: 'ESP32 phòng ngủ mất kết nối (luật)' }).first();
    await expect(notice).toContainText('Thông báo từ luật');
  });

  test('đến giờ theo đồng hồ e2e → ESP32 nói; trong thời gian chờ thì bỏ qua có lý do', async ({ page, sim, openGuest, signIn }) => {
    test.setTimeout(60_000);
    const api = await rulesApi(page.request, sim);
    await api.clear();
    await clock({ at: '2027-01-04T06:59:57+07:00' }); // a Monday
    await api.create({ condition: { type: 'time', time: '07:00', days: [1] }, action: { type: 'speak', text: 'Chào buổi sáng' } });
    await api.create({ condition: { type: 'presence', to: 'online' }, action: { type: 'notify', message: 'ESP32 đã kết nối lại' }, cooldownSeconds: 600 });
    await openRules(page, openGuest, signIn);

    const runs = page.getByTestId('rule-runs');
    await expect(runs).toContainText('Đến giờ 07:00', { timeout: 20_000 });
    // The speech result depends on the TTS stub: either spoken, or a failure that says why. Never left running.
    await expect(runs.locator('li').filter({ hasText: 'Đến giờ 07:00' }).locator('[data-state]')).toHaveAttribute('data-state', /^(ok|failed)$/, { timeout: 20_000 });

    // Back to the real clock before the board drops: alerts dated in 2027 would sort above every later one.
    await clock({ reset: true });
    // Reconnect twice within the 600 s cooldown: the first runs, the second is skipped with the reason.
    await sim.setDevice(false); await sim.setDevice(true);
    await expect(runs.locator('li').filter({ hasText: 'ESP32 kết nối lại' })).toHaveCount(1, { timeout: 15_000 });
    await sim.setDevice(false); await sim.setDevice(true);
    const reconnects = runs.locator('li').filter({ hasText: 'ESP32 kết nối lại' });
    await expect(reconnects).toHaveCount(2, { timeout: 15_000 });
    await expect(reconnects.first()).toContainText('Bỏ qua: còn trong thời gian chờ 600 giây');
    await api.clear();
  });
});
