import { expect, OWNER, test } from './fixtures/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { bigEnoughTargets, noHorizontalScroll } from './support/layout';

/**
 * CB: the in-app alert box. The simulated ESP32 sends a sensor series; SensorMonitor's own
 * hold time and hysteresis decide (hold shortened to 2 s here through the existing settings API,
 * restored afterwards). Offline comes from the gateway's heartbeat (TUNNEL_HEARTBEAT_MISSES=1 so a
 * silent board is dropped within 30 s instead of 45 s). The open tab must update over /api/live
 * with every request to another host blocked.
 */
async function restartBackend(env: Record<string, string>) {
  const response = await fetch(`${process.env.E2E_CONTROL_URL}/restart`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ env }),
  });
  expect(response.ok, await response.text()).toBe(true);
}

async function setLimits(request: APIRequestContext, change: Record<string, number>) {
  const login = await request.post('/api/auth/login', { data: OWNER });
  const { accessToken } = await login.json();
  const response = await request.post('/api/alerts/settings', { headers: { Authorization: `Bearer ${accessToken}` }, data: change });
  expect(response.ok(), await response.text()).toBe(true);
}

/** Opens Cảnh báo with only this site reachable; returns a marker proving the page never reloaded. */
async function openAlerts(page: Page, openGuest: () => Promise<void>, signIn: () => Promise<void>) {
  const host = new URL(process.env.E2E_BASE_URL!).host;
  await page.route(url => url.host !== host, route => route.abort('blockedbyclient'));
  await openGuest();
  await signIn();
  await page.goto('/app/canh-bao');
  await expect(page.getByRole('heading', { name: 'Cảnh báo', exact: true })).toBeVisible();
  await expect(page.getByTestId('alerts-limits')).toContainText('2 giây');
  await page.evaluate(() => { (window as unknown as { tabMarker: number }).tabMarker = 1; });
}

const ids = (page: Page, kind: string) =>
  page.locator(`[data-testid^="alert-item-"][data-kind="${kind}"]`).evaluateAll(items => items.map(i => i.getAttribute('data-testid')!));

/** Alerts of this kind not on the list before. Counting rows would miss one once the first page (30) is full. */
const fresh = async (page: Page, kind: string, before: string[]) => (await ids(page, kind)).filter(id => !before.includes(id)).length;

test.describe('cảnh báo', () => {
  test.beforeAll(async () => { await restartBackend({ TUNNEL_HEARTBEAT_MISSES: '1' }); });
  test.afterAll(async () => { await restartBackend({ TUNNEL_HEARTBEAT_MISSES: '' }); });
  test.beforeEach(async ({ page }) => { await setLimits(page.request, { holdSeconds: 2 }); });
  test.afterEach(async ({ page }) => { await setLimits(page.request, { holdSeconds: 60 }); });

  test('khách thấy yêu cầu đăng nhập', async ({ page, openGuest }) => {
    await openGuest('/app/canh-bao');
    await expect(page.getByText('Cần đăng nhập')).toBeVisible();
  });

  test('ngoài ngưỡng đủ lâu: đúng 1 cảnh báo; phục hồi rồi vượt lại: cảnh báo mới; tab nhận qua live', async ({ page, sim, openGuest, signIn, shot, expectNoSeriousA11y }) => {
    test.setTimeout(90_000);
    await openAlerts(page, openGuest, signIn);
    const before = await ids(page, 'temperature_high');

    await sim.sensor(36, 60);
    const active = page.locator('[data-testid^="alert-active-"][data-kind="temperature_high"]');
    await expect(active).toHaveCount(1, { timeout: 20_000 });
    await expect(active.locator('[data-slot="badge"]')).toHaveText('Nhiệt độ cao');
    await expect(active).toContainText(/36,0 °C \(ngưỡng 33,0 °C\)/);
    await expect(active.locator('time')).toHaveAttribute('datetime', /T/);
    await expect(page.getByText('Có cảnh báo mới.')).toBeVisible();
    // Still too hot for several more reports: still exactly one alert.
    await page.waitForTimeout(6_000);
    await expect(active).toHaveCount(1);
    expect(await fresh(page, 'temperature_high', before)).toBe(1);
    await noHorizontalScroll(page);
    await bigEnoughTargets(page);
    await expect(page.locator('#main [style]')).toHaveCount(0);
    await expect(page.locator('#main')).not.toContainText(/\b(?:Online|Offline)\b/i);
    await expectNoSeriousA11y('cảnh báo');
    await shot('canh-bao');

    // 32,6 °C is inside the limit but not by the 0,5 °C margin: still open. 30 °C: recovered.
    await sim.sensor(32.6, 60);
    await page.waitForTimeout(5_000);
    await expect(active).toHaveCount(1);
    await sim.sensor(30, 60);
    await expect(active).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId('alerts-none')).toBeVisible();
    const [firstId] = (await ids(page, 'temperature_high')).filter(id => !before.includes(id));
    await expect(page.getByTestId(firstId!)).toHaveAttribute('data-state', 'closed');
    await expect(page.getByTestId(firstId!).locator('[data-state="confirmed"]')).toHaveText('Đã phục hồi');
    await expect(page.getByTestId(firstId!)).toContainText('Đã phục hồi: trở lại trong ngưỡng, 30,0 °C');

    await sim.sensor(36.5, 60);
    await expect(active).toHaveCount(1, { timeout: 20_000 });
    expect(await fresh(page, 'temperature_high', before)).toBe(2);
    expect(await page.evaluate(() => (window as unknown as { tabMarker?: number }).tabMarker), 'no reload').toBe(1);
    await sim.sensor(27.4, 61);
    await expect(active).toHaveCount(0, { timeout: 15_000 });
  });

  test('tách mạng ESP32 (ngừng heartbeat): đúng 1 cảnh báo offline theo gateway, đóng khi kết nối lại', async ({ page, sim, openGuest, signIn }) => {
    test.setTimeout(120_000);
    await openAlerts(page, openGuest, signIn);
    const before = await ids(page, 'offline');

    await sim.freeze();
    const active = page.locator('[data-testid^="alert-active-"][data-kind="offline"]');
    await expect(active).toHaveCount(1, { timeout: 45_000 });
    await expect(active).toContainText('ESP32 mất kết nối');
    await page.waitForTimeout(16_000); // another heartbeat period: no second event
    expect(await fresh(page, 'offline', before)).toBe(1);

    await sim.reset(); // the board reconnects (hello)
    await expect(active).toHaveCount(0, { timeout: 15_000 });
    const [offlineId] = (await ids(page, 'offline')).filter(id => !before.includes(id));
    await expect(page.getByTestId(offlineId!)).toContainText('Đã phục hồi: ESP32 kết nối lại');
    expect(await page.evaluate(() => (window as unknown as { tabMarker?: number }).tabMarker), 'no reload').toBe(1);
  });
});
