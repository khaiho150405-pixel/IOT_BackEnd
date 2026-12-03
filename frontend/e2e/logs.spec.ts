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

/** Phone: source, days and file are behind "Lọc thêm". */
async function moreFilters(page: Page) {
  const toggle = page.getByTestId('log-more-filters');
  if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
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
    await page.getByTestId('log-level-info').click();
    await allRows(page, 'data-level', 'info');
    await moreFilters(page);
    await page.getByTestId('log-source-filter').selectOption('web');
    await allRows(page, 'data-source', 'web');
    await page.getByRole('button', { name: 'Xóa lọc' }).click();
    await expect(page.getByTestId('log-level-info')).toHaveAttribute('aria-pressed', 'false');

    // Search (label of the action, Vietnamese with accents).
    await page.getByTestId('log-search').fill('tắt đèn');
    await page.getByTestId('log-apply').click();
    // The search also matches the detail (e.g. "Gửi câu cho trợ lý" whose sentence was "tắt đèn" in control.spec):
    // check the whole row, including the collapsed "Chi tiết", not only the title line.
    await expect.poll(async () => (await rows(page).allTextContents()).every(t => t.toLowerCase().includes('tắt đèn'))).toBe(true);
    await expect(rows(page).first()).toBeVisible();
    await page.getByRole('button', { name: 'Xóa lọc' }).click();

    // CSV of what is shown.
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('log-csv').click()]);
    expect(download.suggestedFilename()).toMatch(/^nhat-ky-actions-\d{4}-\d{2}-\d{2}\.csv$/);
    const csv = readFileSync((await download.path())!, 'utf8');
    expect(csv.split('\r\n')[0]).toBe('﻿thoi_diem,muc,nguon,thiet_bi,nguoi,hanh_dong,ket_qua,noi_dung,chi_tiet');
    expect(csv).toContain('Tắt đèn');

    // Live follow: a new command shows on top without reloading the page.
    await page.getByTestId('log-follow').click();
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
    await page.getByTestId('log-level-error').click();
    await allRows(page, 'data-source', 'boot');
    await page.getByRole('button', { name: 'Xóa lọc' }).click();
    await noHorizontalScroll(page);
    await shot('nhat-ky-thiet-bi');

    // Hệ thống: console lines of the backend (the board's socket among them).
    await openTab(page, 'Hệ thống');
    await expect(rows(page).first()).toBeVisible();
    await moreFilters(page);
    await page.getByTestId('log-source-filter').selectOption('esp32');
    await allRows(page, 'data-source', 'esp32');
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
});
