import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { OWNER, expect, test } from '../fixtures/test';
import type { Page } from '../fixtures/test';
import { bigEnoughTargets, noHorizontalScroll } from '../support/layout';

/**
 * Acceptance of Mức 1 (SPEC 8 "E2E responsive"), one run per size (360, 390, 1440):
 * guest → sign in → LED confirmed → typed command seen in Hội thoại → chart and CSV → set and
 * cancel a timer and a light schedule → sign out. Every screen: no sideways scroll, Vietnamese
 * text intact; on phones the button under a focused field stays visible when the keyboard
 * takes half the screen (simulated by shrinking the viewport).
 */
const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 900;

/** The visible menu entry: sidebar on PC, tab bar or the tab's sub-menu on phones. */
const go = async (page: Page, name: string) => {
  await page.locator('nav.sidebar, nav.tabbar, nav.subnav').getByRole('link', { name, exact: true }).locator('visible=true').first().click();
};

/** Vietnamese text renders as text: lang vi, diacritics present, no replacement characters or mojibake. */
async function vietnameseIntact(page: Page, expected: string) {
  const { lang, text } = await page.evaluate(() => ({ lang: document.documentElement.lang, text: document.body.innerText }));
  expect(lang).toBe('vi');
  expect(text).toContain(expected);
  expect(text).not.toMatch(/�|Ã[\u0080-¿]|Ä[\u0080-¿]|á»/);
}

async function screenOk(page: Page, expected: string) {
  await noHorizontalScroll(page);
  await bigEnoughTargets(page);
  await vietnameseIntact(page, expected);
}

/**
 * Phone keyboard: the viewport loses ~45% of its height while `field` has focus. The `button`
 * that goes with it must be reachable and not hidden under the tab bar or anything else.
 */
async function keyboardLeaves(page: Page, field: string, button: string) {
  if (!phone(page)) return;
  const full = page.viewportSize()!;
  await page.setViewportSize({ width: full.width, height: Math.round(full.height * 0.55) });
  try {
    await page.locator(field).focus();
    const target = page.locator(button);
    await target.scrollIntoViewIfNeeded();
    const box = (await target.boundingBox())!;
    const height = page.viewportSize()!.height;
    expect(box.y, `${button} top on screen`).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, `${button} bottom on screen`).toBeLessThanOrEqual(height);
    const cover = await target.evaluate(element => {
      const r = element.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !hit || hit === element || element.contains(hit) ? null : `${hit.tagName}.${hit.className} ${Math.round(r.top)}-${Math.round(r.bottom)}/${innerHeight}`;
    });
    expect(cover, `${button} is not covered`).toBeNull();
    await noHorizontalScroll(page);
  } finally {
    await page.setViewportSize(full);
  }
}

test.describe('nghiệm thu Mức 1', () => {
  test.setTimeout(120_000);

  test('khách → đăng nhập → đèn → hội thoại → biểu đồ/CSV → hẹn và lịch → đăng xuất', async ({ page, browser, openGuest, sim, shot }, testInfo) => {
    const size = testInfo.project.name;
    mkdirSync('e2e-screenshots', { recursive: true });
    writeFileSync('e2e-screenshots/chromium-version.txt', `${browser.browserType().name()} ${browser.version()}\n`);
    testInfo.annotations.push({ type: 'chromium', description: browser.version() });

    // 1. Guest: public view, two connection states, a way to sign in, no controls.
    await openGuest();
    await expect(page.getByTestId('conn-device')).toHaveAttribute('data-state', 'online');
    await expect(page.getByRole('link', { name: 'Đăng nhập để điều khiển' })).toBeVisible();
    await expect(page.getByTestId('led-toggle')).toHaveCount(0);
    await screenOk(page, 'Nhiệt độ');
    await shot('nghiem-thu-1-khach');

    // 2. Sign in through the form; with the keyboard up the button stays reachable.
    await page.getByRole('link', { name: 'Đăng nhập', exact: true }).first().click();
    await page.getByLabel('Tên đăng nhập').fill(OWNER.username);
    await page.getByLabel('Mật khẩu').fill(OWNER.password);
    await keyboardLeaves(page, '#login-pass', 'form button[type=submit]');
    await screenOk(page, 'Mật khẩu');
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await expect(page.getByTestId('logout')).toBeVisible();

    // 3. Lamp: "Đang gửi" then "Đã xác nhận" with the board's ACK.
    const toggle = page.getByTestId('led-toggle');
    await expect(toggle).toBeEnabled();
    const before = (await sim.info()).ledEnabled;
    await toggle.click();
    await expect(page.getByTestId('cmd-state')).toHaveAttribute('data-state', 'confirmed');
    await expect(page.getByTestId('cmd-state')).toContainText('Đã xác nhận');
    expect((await sim.info()).ledEnabled).toBe(!before);
    await screenOk(page, 'Đã xác nhận');
    await shot('nghiem-thu-2-den');

    // 4. Typed command, then its turn in Hội thoại.
    const sentence = `bật đèn giúp mình, nghiệm thu ${size}`;
    await page.getByTestId('text-input').fill(sentence);
    await keyboardLeaves(page, '[data-testid=text-input]', '[data-testid=text-send]');
    await page.getByTestId('text-send').click();
    const link = page.getByRole('link', { name: 'Xem lượt này trong Hội thoại' });
    await expect(link).toBeVisible({ timeout: 20_000 });
    await link.click();
    const id = new URL(page.url()).searchParams.get('luot');
    const turn = page.getByTestId(`chat-item-${id}`);
    await expect(turn).toHaveAttribute('aria-current', 'true');
    await expect(turn).toContainText(sentence);
    await screenOk(page, 'Hội thoại');
    await turn.scrollIntoViewIfNeeded();
    await shot('nghiem-thu-3-hoi-thoai');

    // 5. Chart and CSV of the same range.
    await go(page, 'Môi trường');
    await page.getByTestId('range-24h').click();
    await expect(page.getByTestId('range-24h')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('chart-temperature')).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('csv-export').click()]);
    expect(download.suggestedFilename()).toMatch(/^moi-truong-24h-\d{4}-\d{2}-\d{2}\.csv$/);
    const csv = readFileSync((await download.path())!, 'utf8');
    expect(csv.charCodeAt(0), 'UTF-8 BOM').toBe(0xfeff);
    expect(csv.slice(1).split(/\r\n/)[0]).toBe('thoi_diem,so_mau,nhiet_do_tb,nhiet_do_min,nhiet_do_max,do_am_tb,do_am_min,do_am_max');
    await screenOk(page, 'Môi trường');
    await shot('nghiem-thu-4-moi-truong');

    // 6. Set and cancel a timer; save and delete a light schedule.
    await go(page, 'Lịch');
    await page.getByLabel('Số phút').fill('3');
    await page.getByLabel('Ghi chú (không bắt buộc)').fill(`nghiệm thu ${size}`);
    await keyboardLeaves(page, '#timer-label', '[data-testid=timer-save]');
    await page.getByTestId('timer-save').click();
    const timer = page.getByRole('listitem').filter({ hasText: `nghiệm thu ${size}` });
    await expect(timer).toContainText(/Còn [23] phút/);
    await timer.getByRole('button', { name: /Hủy/ }).click();
    await expect(timer).toHaveCount(0);
    await page.getByLabel('Giờ (giờ Việt Nam)').fill('23:58');
    await expect(page.getByTestId('schedule-preview')).toContainText('Asia/Ho_Chi_Minh');
    await page.getByTestId('schedule-save').click();
    await expect(page.getByTestId('schedule-save-state')).toHaveAttribute('data-state', 'confirmed');
    const saved = page.locator('[data-testid^="schedule-delete-"]');
    await expect(saved).toHaveCount(1);
    await screenOk(page, 'Lần chạy kế');
    await shot('nghiem-thu-5-lich');
    await saved.click();
    await expect(page.getByTestId('schedules-empty')).toBeVisible();

    // 7. Sign out: private screens are gone, and stay gone after a reload.
    await page.getByTestId('logout').click();
    await expect(page.getByRole('link', { name: 'Đăng nhập', exact: true }).first()).toBeVisible();
    await expect(page.getByTestId('logout')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('conn-server')).toHaveAttribute('data-state', 'online');
    await expect(page.getByTestId('logout')).toHaveCount(0);
    await expect(page.getByText('Cần đăng nhập')).toBeVisible();
    await screenOk(page, 'Cần đăng nhập');
    await shot('nghiem-thu-6-dang-xuat');
  });
});
