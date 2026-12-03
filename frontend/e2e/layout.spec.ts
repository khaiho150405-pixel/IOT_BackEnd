import { devices } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/test';

/**
 * UI-A: the layout faults of the owner's review (gop-y 2026-12-03) must not come back. Runs in the
 * 390 project only (the gate of `npm run check`); the desktop checks set their own 1280 × 800 window.
 */
const DESKTOP = {
  viewport: { width: 1280, height: 800 },
  screen: { width: 1280, height: 800 },
  isMobile: false,
  hasTouch: false,
  deviceScaleFactor: 1,
  userAgent: devices['Desktop Chrome'].userAgent,
};

/** Unicode/emoji stand-ins for icons used before UI-A. */
const OLD_GLYPHS = /[⌂⚠◉◷⇄✉◔⚙🔒]/u;
const OWNER_PAGES = ['/app/', '/app/hoi-thoai', '/app/moi-truong', '/app/lich', '/app/canh-bao', '/app/luat', '/app/he-thong', '/app/thong-bao', '/app/them'];
const GUEST_PAGES = ['/app/', '/app/dang-nhap', '/app/lich', '/app/them', '/app/khong-co-trang-nay'];

const pageText = (page: Page) => page.evaluate(() => document.body.textContent ?? '');

test.beforeEach(({ browserName: _browserName }, testInfo) => {
  test.skip(testInfo.project.name !== '390', 'Bố cục cố định cỡ cửa sổ: chạy một lần ở project 390.');
});

test.describe('điện thoại 390 × 844', () => {
  test('(a) hai banner cùng lúc: banner gọn (≤ 120 px), <main> vẫn bắt đầu ở nửa trên màn hình', async ({ page, openGuest, cutServer }) => {
    await page.route(/\/api\/public\/mode$/, route => route.fulfill({ json: { demo: true } }));
    await openGuest('/app/lich');
    await expect(page.getByTestId('demo-banner')).toBeVisible();
    await cutServer(true);
    await expect(page.locator('.banner-stack [role="status"]')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Cần đăng nhập' })).toBeVisible();

    const stack = await page.locator('.banner-stack').boundingBox();
    const main = await page.locator('#main').boundingBox();
    expect(stack, 'banner stack').not.toBeNull();
    expect(main, '<main>').not.toBeNull();
    expect(stack!.height, 'banner stack height').toBeLessThanOrEqual(120);
    expect(main!.y, '<main> top').toBeLessThan(844 / 2);
    const heading = await page.getByRole('heading', { name: 'Cần đăng nhập' }).boundingBox();
    expect(heading!.y + heading!.height, 'lock title above the tab bar').toBeLessThan(844 - 60);
  });

  test('(g) nhãn tab điện thoại trùng nhãn thanh bên (một nguồn nav.ts): "Hội thoại", không còn "Lịch sử"', async ({ page, openGuest }) => {
    await openGuest();
    const pairs = await page.evaluate(() => {
      const side = new Map([...document.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Điều hướng chính"] a')]
        .map(a => [a.getAttribute('href'), a.textContent?.trim()]));
      return [...document.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Thanh tab"] a')]
        .map(a => ({ href: a.getAttribute('href'), tab: a.textContent?.trim(), side: side.get(a.getAttribute('href')) }));
    });
    expect(pairs.map(p => p.tab)).toEqual(['Phòng', 'Lịch', 'Hội thoại', 'Thêm']);
    for (const pair of pairs.filter(p => p.href !== '/app/them')) expect(pair.tab, pair.href ?? '').toBe(pair.side);
    await expect(page.getByRole('navigation', { name: 'Thanh tab' }).getByText('Lịch sử')).toHaveCount(0);
  });

  test('(f, h) không còn ký tự ⌂⚠◉◷⇄✉◔⚙🔒 và chữ Online/Offline ở mọi màn (khách, chủ, ESP32 mất kết nối)', async ({ page, openGuest, signIn, sim }) => {
    for (const path of GUEST_PAGES) {
      await openGuest(path);
      const text = await pageText(page);
      expect(text, path).not.toMatch(OLD_GLYPHS);
      expect(text, path).not.toMatch(/\b(?:Online|Offline)\b/i);
    }
    await openGuest();
    await signIn();
    await sim.setDevice(false);
    await expect(page.getByTestId('conn-device')).toHaveText('ESP32: Ngoại tuyến');
    for (const path of OWNER_PAGES) {
      await page.goto(path);
      await expect(page.getByTestId('logout')).toBeVisible();
      await expect(page.locator('#main h2').first()).toBeVisible();
      const text = await pageText(page);
      expect(text, path).not.toMatch(OLD_GLYPHS);
      expect(text, path).not.toMatch(/\b(?:Online|Offline)\b/i);
    }
  });
});

test.describe('máy tính 1280 × 800', () => {
  test.use(DESKTOP);

  test('(b) trang khoá và trang đăng nhập không có thanh cuộn dọc thừa', async ({ page, openGuest }) => {
    for (const path of ['/app/lich', '/app/dang-nhap']) {
      await openGuest(path);
      await expect(page.getByRole('heading', { name: path === '/app/lich' ? 'Cần đăng nhập' : 'Đăng nhập' })).toBeVisible();
      const extra = await page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight);
      expect(extra, `${path}: vertical scroll`).toBeLessThanOrEqual(0);
    }
  });

  test('(c) nút Đăng nhập ở nửa phải topbar, gọn 32–36 px; ẩn ở /dang-nhap; trang khoá chỉ một nút', async ({ page, openGuest }) => {
    await openGuest();
    const button = page.getByTestId('topbar-login');
    await expect(button).toBeVisible();
    await expect(button).toHaveAccessibleName('Đăng nhập');
    const box = (await button.boundingBox())!;
    const bar = (await page.locator('header.topbar').boundingBox())!;
    expect(box.x, 'left edge in the right half').toBeGreaterThan(bar.x + bar.width / 2);
    expect(box.height).toBeGreaterThanOrEqual(32);
    expect(box.height).toBeLessThanOrEqual(36);

    await page.goto('/app/dang-nhap');
    await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible();
    await expect(page.getByTestId('topbar-login')).toHaveCount(0);

    await page.goto('/app/lich');
    await expect(page.getByRole('heading', { name: 'Cần đăng nhập' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Đăng nhập', exact: true })).toHaveCount(1);
    await expect(page.locator('#main [data-state="forbidden"] svg').first()).toBeVisible();
  });

  test('(d) card đăng nhập căn giữa vùng nội dung, rộng tối đa 420 px', async ({ page, openGuest }) => {
    await openGuest('/app/dang-nhap');
    const card = (await page.getByTestId('login-card').boundingBox())!;
    const main = (await page.locator('#main').boundingBox())!;
    expect(card.width).toBeLessThanOrEqual(420);
    expect(Math.abs((card.x + card.width / 2) - (main.x + main.width / 2)), 'centre offset').toBeLessThanOrEqual(2);
  });

  test('(e) icon thanh bên 18 px, cùng toạ độ x; nhãn thẳng hàng', async ({ page, openGuest, signIn }) => {
    await openGuest();
    await signIn();
    const sidebar = page.getByRole('navigation', { name: 'Điều hướng chính' });
    await expect(sidebar.getByRole('link', { name: 'Hội thoại' })).toBeVisible();
    const boxes = await sidebar.locator('a').evaluateAll(links => links.map(a => {
      const icon = a.querySelector('svg')!.getBoundingClientRect();
      const label = a.querySelector('span:last-child')!.getBoundingClientRect();
      return { icon: icon.x, width: icon.width, label: label.x };
    }));
    expect(boxes.length).toBeGreaterThanOrEqual(8);
    for (const box of boxes) {
      expect(box.icon).toBeCloseTo(boxes[0]!.icon, 0);
      expect(box.label).toBeCloseTo(boxes[0]!.label, 0);
      expect(box.width).toBeCloseTo(18, 0);
    }
  });
});
