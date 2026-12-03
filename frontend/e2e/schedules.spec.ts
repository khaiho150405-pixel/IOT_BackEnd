import { expect, test } from './fixtures/test';
import type { Page } from './fixtures/test';
import { bigEnoughTargets, noHorizontalScroll } from './support/layout';

/** Moves the backend's e2e clock (POST /__test/clock, only with AIOT_E2E=1 and from this machine). */
async function clock(body: { at?: string; advanceMs?: number; reset?: true }) {
  const response = await fetch(`${process.env.E2E_BASE_URL}/__test/clock`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  expect(response.ok, 'e2e clock').toBe(true);
}

async function openSchedules(page: Page, openGuest: (path?: string) => Promise<void>, signIn: () => Promise<void>) {
  await openGuest();
  await signIn();
  // Start from a known lamp state: off.
  const toggle = page.getByTestId('led-toggle');
  await expect(toggle).toBeEnabled();
  if (await toggle.getAttribute('aria-checked') === 'true') {
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
  }
  await page.getByRole('link', { name: 'Lịch' }).first().click();
  await expect(page.getByRole('heading', { name: 'Hẹn giờ và lịch đèn' })).toBeVisible();
  await expect(page.getByTestId('schedule-save')).toBeVisible();
}

/** Fills the form for a one-time schedule on a date (local time of the room). */
async function onceAt(page: Page, action: 'Bật đèn' | 'Tắt đèn', date: string, time: string) {
  await page.getByLabel('Hành động').selectOption({ label: action });
  await page.getByLabel('Giờ (giờ Việt Nam)').fill(time);
  await page.getByLabel('Ngày').fill(date);
}

test.afterEach(async () => { await clock({ reset: true }); });

async function checkLayout(page: Page) {
  await noHorizontalScroll(page);
  await bigEnoughTargets(page);
  const main = page.locator('#main');
  await expect(main.locator('[style]')).toHaveCount(0);
  const overflowing = await main.locator('[data-slot="card"], form').evaluateAll(elements =>
    elements.filter(element => element.scrollWidth > element.clientWidth).map(element => element.getAttribute('aria-labelledby')),
  );
  expect(overflowing, 'cards and forms should contain their content').toEqual([]);
}

test.describe('Hẹn giờ', () => {
  test('đặt hẹn đếm ngược, thấy thời gian còn lại, rồi hủy', async ({ page, openGuest, signIn }) => {
    await openSchedules(page, openGuest, signIn);
    await page.getByLabel('Số phút').fill('5');
    await page.getByLabel('Ghi chú (không bắt buộc)').fill('tắt bếp');
    await page.getByTestId('timer-save').click();
    await expect(page.getByTestId('timer-state')).toHaveAttribute('data-state', 'confirmed');
    const item = page.getByRole('listitem').filter({ hasText: 'Hẹn giờ: tắt bếp' });
    await expect(item).toContainText(/Còn 4 phút|Còn 5 phút/);
    await checkLayout(page);
    await item.getByRole('button', { name: /Hủy/ }).click();
    await expect(item).toHaveCount(0);
    await expect(page.getByTestId('timers-empty')).toBeVisible();
  });
});

test.describe('Lịch đèn', () => {
  test('xem trước hành động, múi giờ, lần chạy kế; chạy khi đã đóng tab; kết quả hiện khi mở lại', async ({ page, openGuest, signIn, sim, shot, expectNoSeriousA11y }) => {
    await clock({ at: '2027-01-04T06:58:00+07:00' }); // a Monday
    await sim.ack('ok');
    await openSchedules(page, openGuest, signIn);
    await onceAt(page, 'Bật đèn', '2027-01-04', '07:00');
    const preview = page.getByTestId('schedule-preview');
    await expect(preview).toContainText('Sẽ bật đèn lúc');
    await expect(preview).toContainText('07:00');
    await expect(preview).toContainText('Thứ Hai');
    await expect(preview).toContainText('Asia/Ho_Chi_Minh');
    await page.getByTestId('schedule-save').click();
    await expect(page.getByTestId('schedule-save-state')).toHaveAttribute('data-state', 'confirmed');
    await expect(page.getByText(/Lần chạy kế: .*07:00/)).toBeVisible();
    expect((await sim.info()).ledEnabled).toBe(false);

    // The app is closed (no page of it left open): the backend runs the schedule alone.
    await page.goto('about:blank');
    await clock({ at: '2027-01-04T07:00:02+07:00' });
    await expect.poll(async () => (await sim.info()).ledEnabled, { timeout: 15_000 }).toBe(true);

    // Opened again later (the session comes back from the cookie): the result is there.
    await page.goto('/app/lich');
    await expect(page.getByTestId('logout')).toBeVisible();
    const result = page.locator('[data-testid^="schedule-result-"]').first();
    await expect(result).toHaveAttribute('data-state', 'ok');
    await expect(result).toContainText('Đã chạy');
    await expect(page.getByTestId('schedule-runs')).toContainText('ESP32 đã xác nhận');
    await checkLayout(page);
    await expectNoSeriousA11y('lich');
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot('lich');
    await page.getByRole('heading', { name: 'Lịch đèn đã lưu' }).evaluate(element => element.scrollIntoView({ block: 'start' }));
    await shot('lich-ket-qua');
    // The spent one-time schedule is removed so later runs start empty.
    for (const button of await page.locator('[data-testid^="schedule-delete-"]').all()) await button.click();
    await expect(page.getByTestId('schedules-empty')).toBeVisible();
  });

  test('tạo lịch tạm dừng rồi sửa hành động, giờ, ngày lặp và bật lại', async ({ page, openGuest, signIn }) => {
    await clock({ at: '2027-01-04T06:58:00+07:00' });
    await openSchedules(page, openGuest, signIn);
    await onceAt(page, 'Bật đèn', '2027-01-04', '07:30');
    const enabled = page.getByRole('switch', { name: 'Bật lịch' });
    await enabled.click();
    await page.getByTestId('schedule-save').click();
    const saved = page.getByRole('region', { name: 'Lịch đèn đã lưu' });
    const item = saved.getByRole('listitem');
    await expect(item).toContainText('Đã tạm dừng');
    await expect(item).toContainText('Lần chạy kế: không có');

    await item.getByRole('button', { name: /Sửa lịch/ }).click();
    await expect(page.getByRole('heading', { name: 'Sửa lịch đèn' })).toBeFocused();
    await expect(page.getByLabel('Giờ (giờ Việt Nam)')).toHaveValue('07:30');
    await expect(enabled).toHaveAttribute('aria-checked', 'false');
    await page.getByLabel('Hành động').selectOption('led_off');
    await page.getByLabel('Giờ (giờ Việt Nam)').fill('08:15');
    await page.getByRole('button', { name: 'Lặp theo thứ' }).click();
    await page.getByRole('button', { name: 'Chủ nhật' }).click();
    await enabled.click();
    await checkLayout(page);
    await page.getByTestId('schedule-save').click();
    await expect(page.getByTestId('schedule-save-state')).toHaveAttribute('data-state', 'confirmed');
    await expect(item).toHaveCount(1);
    await expect(item).toContainText('Tắt đèn lúc 08:15');
    await expect(item).toContainText('Chủ nhật');
    await expect(item).toContainText(/Lần chạy kế: .*08:15/);
    await page.getByRole('button', { name: 'Đóng chỉnh sửa' }).click();
    await expect(item.getByRole('button', { name: /Sửa lịch/ })).toBeFocused();
    await item.getByRole('button', { name: /Xóa lịch/ }).click();
    await expect(page.getByTestId('schedules-empty')).toBeVisible();
  });

  test('ESP32 offline lúc đến hạn: ghi rõ thất bại và không gửi lại khi board trở lại', async ({ page, openGuest, signIn, sim }) => {
    await clock({ at: '2027-01-05T20:58:00+07:00' });
    await openSchedules(page, openGuest, signIn);
    await onceAt(page, 'Bật đèn', '2027-01-05', '21:00');
    await page.getByTestId('schedule-save').click();
    await expect(page.getByTestId('schedule-save-state')).toHaveAttribute('data-state', 'confirmed');
    await sim.setDevice(false);
    await clock({ at: '2027-01-05T21:00:02+07:00' });
    const result = page.locator('[data-testid^="schedule-result-"]').first();
    await expect(result).toHaveAttribute('data-state', 'failed', { timeout: 15_000 });
    await expect(page.locator('[data-testid^="schedule-detail-"]').first()).toContainText('ESP32 offline lúc đến hạn');
    await sim.setDevice(true);
    await expect.poll(async () => (await sim.info()).simConnected).toBe(true);
    await page.waitForTimeout(2500);
    expect((await sim.info()).ledEnabled, 'the failed run is not replayed').toBe(false);
    for (const button of await page.locator('[data-testid^="schedule-delete-"]').all()) await button.click();
    await expect(page.getByTestId('schedules-empty')).toBeVisible();
  });
});
