import { readFileSync } from 'node:fs';
import { expect, OWNER, test } from './fixtures/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { bigEnoughTargets, noHorizontalScroll } from './support/layout';

/**
 * LG: Nhật ký (owner only). Lines are made with actions the e2e backend already has: LED commands
 * (tab Thao tác), closing / reconnecting and rebooting the simulated ESP32 (tab Thiết bị), and the
 * console lines those produce (tab Hệ thống).
 */
async function ownerToken(request: APIRequestContext) {
  const response = await request.post('/api/auth/login', { data: OWNER });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).accessToken as string;
}

async function led(request: APIRequestContext, token: string, deviceId: string, enabled: boolean) {
  const response = await request.post(`/api/devices/${encodeURIComponent(deviceId)}/led`, {
    headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': crypto.randomUUID() }, data: { enabled },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

const rows = (page: Page) => page.getByTestId('log-row');

/** Phone (< 1024 px): levels, source, days, file, follow and CSV are in the sheet "Bộ lọc"; desktop: one row. */
async function openFilters(page: Page) {
  const button = page.getByTestId('log-filters');
  if (await button.isVisible()) {
    await button.click();
    await expect(page.getByRole('dialog', { name: 'Bộ lọc' })).toBeVisible();
  }
}

async function closeFilters(page: Page) {
  const done = page.getByTestId('log-filters-done');
  if (await done.isVisible()) {
    await done.click();
    await expect(page.getByRole('dialog', { name: 'Bộ lọc' })).toHaveCount(0);
  }
}

async function clearFilters(page: Page) {
  await openFilters(page);
  await page.getByRole('button', { name: 'Xóa lọc' }).click();
  await closeFilters(page);
}

async function openTab(page: Page, label: string) {
  await page.getByRole('tab', { name: label }).click();
  await expect(page.getByRole('tab', { name: label })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-state="loading"]')).toHaveCount(0);
}

/** Every visible row has this attribute value (and there is at least one row). */
async function allRows(page: Page, attribute: string, value: string) {
  await expect(rows(page).first()).toBeVisible();
  await expect.poll(async () => [...new Set(await rows(page).evaluateAll((els, a) => els.map(e => e.getAttribute(a)), attribute))]).toEqual([value]);
}

test.describe('nhật ký', () => {
  test('khách: không thấy mục Nhật ký, /nhat-ky cần đăng nhập, API trả 401', async ({ page, openGuest }) => {
    await openGuest('/app/them');
    await expect(page.getByRole('link', { name: 'Nhật ký' })).toHaveCount(0);
    await openGuest('/app/nhat-ky');
    await expect(page.getByText('Cần đăng nhập')).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    for (const path of ['/api/logs', '/api/logs?tab=system', '/api/logs.csv', '/api/logs/meta', '/api/logs/files/backend.log'])
      expect((await page.request.get(path)).status(), path).toBe(401);
    await noHorizontalScroll(page);
  });

  test('tài khoản thành viên (admin): không thấy mục Nhật ký, /nhat-ky báo thiếu quyền, API trả 403', async ({ page, openGuest }) => {
    // The owner creates a member account (role admin) through the existing account API.
    const token = await ownerToken(page.request);
    const member = { username: `ban-lg-${Date.now().toString(36)}`, password: 'mat-khau-ban-123', displayName: 'Bạn nhóm' };
    const created = await page.request.post('/api/users', { headers: { Authorization: `Bearer ${token}` }, data: member });
    expect(created.ok(), await created.text()).toBe(true);
    expect((await created.json()).role).toBe('admin');
    const login = await page.request.post('/api/auth/login', { data: { username: member.username, password: member.password } });
    const memberToken = (await login.json()).accessToken as string;
    for (const path of ['/api/logs', '/api/logs?tab=system', '/api/logs.csv', '/api/logs/meta', '/api/logs/files/backend.log']) {
      const response = await page.request.get(path, { headers: { Authorization: `Bearer ${memberToken}` } });
      expect(response.status(), path).toBe(403);
      expect((await response.json()).code, path).toBe('FORBIDDEN');
    }

    await openGuest();
    await page.getByRole('link', { name: 'Đăng nhập', exact: true }).click();
    await page.getByLabel('Tên đăng nhập').fill(member.username);
    await page.getByLabel('Mật khẩu').fill(member.password);
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await expect(page.getByTestId('logout')).toBeVisible();
    await page.goto('/app/them');
    await expect(page.getByRole('link', { name: 'Hệ thống' }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Nhật ký' })).toHaveCount(0);
    await page.goto('/app/nhat-ky');
    await expect(page.getByText('Chỉ chủ xem được Nhật ký')).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    await noHorizontalScroll(page);
  });

  test('chủ: ba tab có dòng, lọc mức và nguồn, tìm, theo dõi trực tiếp, xuất CSV, không lộ bí mật', async ({ page, sim, openGuest, signIn, shot, expectNoSeriousA11y }) => {
    test.setTimeout(150_000);
    const { deviceId } = await sim.info();
    expect(deviceId).toBeTruthy();
    const token = await ownerToken(page.request);
    await led(page.request, token, deviceId!, true);
    await led(page.request, token, deviceId!, false);
    await sim.setDevice(false);
    await sim.setDevice(true);
    await sim.reboot(9);
    // The boot is seen on the first sensor report after the reboot.
    await expect.poll(async () => {
      const response = await page.request.get('/api/logs?tab=device&source=boot', { headers: { Authorization: `Bearer ${token}` } });
      return (await response.json()).items.length;
    }, { timeout: 15_000 }).toBeGreaterThan(0);

    await openGuest();
    await signIn();
    // Phone: the entry sits in "Thêm"; desktop: in the sidebar.
    const viewport = page.viewportSize()!;
    if (viewport.width < 900) {
      await page.getByRole('link', { name: 'Thêm' }).click();
      await page.getByRole('main').getByRole('link', { name: 'Nhật ký' }).click();
    } else {
      await page.getByRole('navigation').getByRole('link', { name: 'Nhật ký' }).click();
    }
    await expect(page.getByRole('heading', { name: 'Nhật ký' })).toBeVisible();
    await page.evaluate(() => { (window as unknown as { lgMarker: number }).lgMarker = 1; });

    // Thao tác: the LED commands, newest first.
    await expect(rows(page).first()).toBeVisible();
    await expect(rows(page).filter({ hasText: 'Tắt đèn' }).first()).toBeVisible();
    await expect(rows(page).filter({ hasText: 'Bật đèn' }).first()).toBeVisible();
    await noHorizontalScroll(page);
    await bigEnoughTargets(page);
    await expectNoSeriousA11y('nhật ký thao tác');
    await shot('nhat-ky-thao-tac');

    // Level and source filters.
    await openFilters(page);
    await page.getByTestId('log-level-info').click();
    await allRows(page, 'data-level', 'info');
    await page.getByTestId('log-source-filter').selectOption('web');
    await allRows(page, 'data-source', 'web');
    await page.getByRole('button', { name: 'Xóa lọc' }).click();
    await expect(page.getByTestId('log-level-info')).toHaveAttribute('aria-pressed', 'false');
    await closeFilters(page);

    // Search (label of the action, Vietnamese with accents).
    await page.getByTestId('log-search').fill('tắt đèn');
    await page.getByTestId('log-apply').click();
    // The search also matches the detail (e.g. "Gửi câu cho trợ lý" whose sentence was "tắt đèn" in control.spec):
    // check the whole row, including the collapsed "Chi tiết", not only the title line.
    await expect.poll(async () => (await rows(page).allTextContents()).every(t => t.toLowerCase().includes('tắt đèn'))).toBe(true);
    await expect(rows(page).first()).toBeVisible();
    await clearFilters(page);

    // CSV of what is shown.
    await openFilters(page);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('log-csv').click()]);
    expect(download.suggestedFilename()).toMatch(/^nhat-ky-actions-\d{4}-\d{2}-\d{2}\.csv$/);
    const csv = readFileSync((await download.path())!, 'utf8');
    expect(csv.split('\r\n')[0]).toBe('﻿thoi_diem,muc,nguon,thiet_bi,nguoi,hanh_dong,ket_qua,noi_dung,chi_tiet');
    expect(csv).toContain('Tắt đèn');

    // Live follow: a new command shows on top, marked new, without reloading the page. Source "web"
    // only: rules/schedules specs of an earlier project move the e2e backend's clock, and an alert
    // stamped in the future ("05/01") would be the follow key, so nothing "now" is newer than it.
    await page.getByTestId('log-source-filter').selectOption('web');
    await allRows(page, 'data-source', 'web');
    await page.getByTestId('log-follow').click();
    await closeFilters(page);
    await expect(page.getByTestId('log-following')).toBeVisible();
    const before = await rows(page).count();
    await led(page.request, token, deviceId!, true);
    await expect(rows(page).first()).toHaveAttribute('data-fresh', 'true', { timeout: 15_000 });
    await expect(rows(page).first()).toContainText('Bật đèn');
    expect(await rows(page).count()).toBeGreaterThan(before);
    expect(await page.evaluate(() => (window as unknown as { lgMarker?: number }).lgMarker)).toBe(1);

    // Thiết bị: disconnect with its reason, reconnect, restart with the reset reason.
    await openTab(page, 'Thiết bị');
    await expect(rows(page).filter({ hasText: 'ESP32 mất kết nối' }).first()).toBeVisible();
    await expect(rows(page).filter({ hasText: 'ESP32 đã kết nối' }).first()).toBeVisible();
    await expect(rows(page).filter({ hasText: 'Sụt nguồn (brownout)' }).first()).toBeVisible();
    await openFilters(page);
    await page.getByTestId('log-level-error').click();
    await allRows(page, 'data-source', 'boot');
    await page.getByRole('button', { name: 'Xóa lọc' }).click();
    await closeFilters(page);
    await noHorizontalScroll(page);
    await shot('nhat-ky-thiet-bi');

    // Hệ thống: console lines of the backend (the board's socket among them).
    await openTab(page, 'Hệ thống');
    await expect(rows(page).first()).toBeVisible();
    await openFilters(page);
    await page.getByTestId('log-source-filter').selectOption('esp32');
    await allRows(page, 'data-source', 'esp32');
    await closeFilters(page);
    await noHorizontalScroll(page);
    await bigEnoughTargets(page);
    await shot('nhat-ky-he-thong');

    // Nothing secret in the page: not the access token, not the password, not the refresh cookie.
    const html = await page.content();
    expect(html.includes(token)).toBe(false);
    expect(html.includes(OWNER.password)).toBe(false);
    const cookies = await page.context().cookies();
    for (const cookie of cookies) expect(html.includes(cookie.value), cookie.name).toBe(false);
  });

  test('bố cục: bảng gọn từ 1024 px (dòng ≤ 44 px, lọc và header dính, ≥ 12 dòng một màn); điện thoại: thẻ, nút Bộ lọc mở Sheet; mã hành động đã Việt hoá', async ({ page, sim, openGuest, signIn }) => {
    test.setTimeout(150_000);
    const { deviceId } = await sim.info();
    const token = await ownerToken(page.request);
    for (let i = 0; i < 20; i++) await led(page.request, token, deviceId!, i % 2 === 0);
    // LG3: an LED command without ACK (the gateway's English error in the detail) and a typed command (" -> led_on").
    const headers = { Authorization: `Bearer ${token}` };
    await sim.ack('drop');
    const lost = await page.request.post(`/api/devices/${encodeURIComponent(deviceId!)}/led`, {
      headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() }, data: { enabled: true }, timeout: 20_000 });
    expect(lost.status()).toBe(504);
    await sim.ack('ok');
    const typed = await page.request.post(`/api/devices/${encodeURIComponent(deviceId!)}/text`, { headers, data: { text: 'bật đèn giúp mình' } });
    expect(typed.ok(), await typed.text()).toBe(true);
    const csv = await (await page.request.get('/api/logs.csv?tab=actions', { headers })).text();
    expect(csv).toContain('ESP32 không xác nhận lệnh đèn (quá thời gian)');
    expect(csv).toContain('bật đèn giúp mình → Bật đèn');
    expect(csv).not.toMatch(/acknowledgement| -> /);
    const desktop = page.viewportSize()!.width >= 1024;
    if (desktop) await page.setViewportSize({ width: 1280, height: 800 });
    await openGuest();
    await signIn();
    await page.goto('/app/nhat-ky');
    await expect(rows(page).first()).toBeVisible();
    expect(await rows(page).count()).toBeGreaterThanOrEqual(20);
    // Action codes are said in Vietnamese: no "led:on", "auth:login", "alert:..." left in the page.
    const main = await page.locator('main').innerText();
    expect(main).not.toMatch(/\b(alert|led|auth|music|user|push|room|device):[a-z_]/);
    // Details too: no English gateway message, the intent in Vietnamese after "→".
    expect(main).not.toMatch(/acknowledgement|timed out| -> /);
    expect(main).toContain('ESP32 không xác nhận lệnh đèn (quá thời gian)');
    expect(main).toContain('bật đèn giúp mình → Bật đèn');
    await noHorizontalScroll(page);

    if (desktop) {
      await expect(page.getByRole('table')).toBeVisible();
      await expect(page.getByTestId('log-filters')).toHaveCount(0);
      expect(await rows(page).first().evaluate(row => row.tagName)).toBe('TR');
      const heights = await rows(page).evaluateAll(els => els.map(e => e.getBoundingClientRect().height));
      expect(Math.max(...heights), 'row height').toBeLessThanOrEqual(44);
      const fit = () => page.evaluate(() => {
        const topbar = document.querySelector('header')!.getBoundingClientRect();
        const bar = document.querySelector('[data-testid="log-filter-bar"]')!.getBoundingClientRect();
        const head = document.querySelector('thead th')!.getBoundingClientRect();
        const shown = [...document.querySelectorAll('[data-testid="log-row"]')]
          .filter(row => { const box = row.getBoundingClientRect(); return box.top >= head.bottom - 1 && box.bottom <= innerHeight + 1; }).length;
        return { scrollY, topbar: topbar.bottom, barTop: bar.top, barBottom: bar.bottom, barHeight: bar.height, headTop: head.top, shown };
      });
      const first = await fit();
      expect(first.shown, `rows on the first screen ${JSON.stringify(first)}`).toBeGreaterThanOrEqual(12);
      // Scrolled: the filter row sticks under the topbar and the table header right under it.
      await page.evaluate(() => window.scrollTo(0, 400));
      const scrolled = await fit();
      expect(scrolled.scrollY, JSON.stringify(scrolled)).toBeGreaterThan(100);
      expect(Math.abs(scrolled.barTop - scrolled.topbar), JSON.stringify(scrolled)).toBeLessThanOrEqual(1);
      expect(Math.abs(scrolled.headTop - scrolled.barBottom), JSON.stringify(scrolled)).toBeLessThanOrEqual(1);
      expect(scrolled.barHeight, 'one row of filters').toBeLessThanOrEqual(56);
      expect(scrolled.shown).toBeGreaterThanOrEqual(12);
      await bigEnoughTargets(page);
      // A click opens the detail sheet; Esc closes it.
      await rows(page).first().click();
      const detail = page.getByRole('dialog', { name: 'Chi tiết dòng nhật ký' });
      await expect(detail).toBeVisible();
      await expect(detail.getByTestId('log-detail')).toContainText('Hành động');
      await page.keyboard.press('Escape');
      await expect(detail).toHaveCount(0);
    } else {
      expect(await rows(page).first().evaluate(row => row.tagName)).toBe('LI');
      await page.getByTestId('log-filters').click();
      const sheet = page.getByRole('dialog', { name: 'Bộ lọc' });
      await expect(sheet).toBeVisible();
      for (const id of ['log-level-info', 'log-source-filter', 'log-follow', 'log-csv']) await expect(sheet.getByTestId(id)).toBeVisible();
      await noHorizontalScroll(page);
      await bigEnoughTargets(page);
      await sheet.getByTestId('log-filters-done').click();
      await expect(sheet).toHaveCount(0);
      await rows(page).first().getByTestId('log-open').click();
      const detail = page.getByRole('dialog', { name: 'Chi tiết dòng nhật ký' });
      await expect(detail).toBeVisible();
      await noHorizontalScroll(page);
      await detail.getByRole('button', { name: 'Đóng' }).click();
      await expect(detail).toHaveCount(0);
    }
  });
});
