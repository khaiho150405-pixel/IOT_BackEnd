import { OWNER, expect, test } from './fixtures/test';
import type { Page } from './fixtures/test';

/** Waits until /sw.js controls the page (the first install claims open pages). */
async function controlled(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 15_000 }).toBe(true);
}

/** Every URL stored in Cache Storage, by cache name. */
const cached = (page: Page) => page.evaluate(async () => {
  const out: Record<string, string[]> = {};
  for (const name of await caches.keys()) {
    const cache = await caches.open(name);
    out[name] = (await cache.keys()).map(request => new URL(request.url).pathname);
  }
  return out;
});

test.describe('PWA', () => {
  test('trình duyệt mới, mọi host ngoài localhost bị chặn: vẫn mở trang, đăng nhập, 0 yêu cầu ra ngoài', async ({ page, context, openGuest, signIn }) => {
    const outside: string[] = [];
    await context.route('**/*', route => {
      const host = new URL(route.request().url()).hostname;
      if (host === '127.0.0.1' || host === 'localhost') return route.continue();
      outside.push(route.request().url());
      return route.abort('blockedbyclient');
    });
    await openGuest();
    await signIn();
    await page.getByRole('link', { name: 'Lịch' }).first().click();
    await expect(page.getByTestId('schedule-save')).toBeVisible();
    await page.getByRole('link', { name: 'Phòng' }).first().click();
    await expect(page.getByTestId('led-toggle')).toBeVisible();
    expect(outside).toEqual([]);
  });

  test('service worker chỉ cache vỏ và tài sản công khai, không bao giờ /api/*', async ({ page, openGuest, signIn }) => {
    await openGuest();
    await controlled(page);
    await signIn();
    // Plenty of API traffic: snapshot, session, schedules, timers, a command.
    await page.getByTestId('led-toggle').click();
    await expect(page.getByTestId('cmd-state')).toHaveAttribute('data-state', 'confirmed');
    await page.getByRole('link', { name: 'Lịch' }).first().click();
    await expect(page.getByTestId('schedule-save')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('logout')).toBeVisible();
    const stores = await cached(page);
    const names = Object.keys(stores);
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^aiot-app-[0-9a-f]{12}$/);
    const paths = stores[names[0]!]!;
    expect(paths).toContain('/app/');
    expect(paths.some(path => path.startsWith('/app/assets/'))).toBe(true);
    expect(paths.filter(path => path.startsWith('/api/') || path.startsWith('/__test/') || path.endsWith('.csv'))).toEqual([]);
    expect(paths.every(path => path === '/app/' || path.startsWith('/app/assets/') || path === '/manifest.webmanifest' || path.startsWith('/icons/'))).toBe(true);
  });

  test('mất đường tới máy chủ: vỏ vẫn mở, hiện mất kết nối, điều khiển khóa; có mạng lại và tải lại tab không gửi trùng lệnh', async ({ page, context, openGuest, signIn, sim, cutServer }) => {
    const ledPosts: string[] = [];
    page.on('request', request => { if (request.method() === 'POST' && /\/led$/.test(request.url())) ledPosts.push(request.url()); });
    await openGuest();
    await controlled(page);
    await signIn();
    const toggle = page.getByTestId('led-toggle');
    await expect(toggle).toBeEnabled();
    const before = (await sim.info()).ledEnabled;
    await toggle.click();
    await expect(page.getByTestId('cmd-state')).toHaveAttribute('data-state', 'confirmed');
    expect(ledPosts).toHaveLength(1);

    // Network gone while the app is open: last data stays with its time, controls lock.
    await context.setOffline(true);
    await cutServer(true);
    await expect(page.getByTestId('conn-server')).toHaveAttribute('data-state', /offline|reconnecting/);
    await expect(toggle).toBeDisabled();
    await expect(page.getByTestId('led-lock')).toContainText(/máy chủ/);
    await expect(page.getByTestId('room-sample')).toContainText('Mẫu cuối lúc');

    // Opened again while offline (installed app, no backend): the shell still opens.
    await page.reload();
    await expect(page.getByText('AIoT Smart Room').first()).toBeVisible();
    await expect(page.getByTestId('conn-server')).toHaveAttribute('data-state', 'offline', { timeout: 20_000 });
    await expect(page.getByTestId('led-toggle')).toHaveCount(0);

    // Back online, tab restored: the command is not sent again.
    await context.setOffline(false);
    await cutServer(false);
    await page.reload();
    await expect(page.getByTestId('conn-server')).toHaveAttribute('data-state', 'online');
    await expect(page.getByTestId('logout')).toBeVisible();
    await page.waitForTimeout(1500);
    expect(ledPosts, 'one click, one LED request').toHaveLength(1);
    expect((await sim.info()).ledEnabled).toBe(!before);
  });

  test('origin riêng: đăng nhập ở 127.0.0.1 không đăng nhập localhost; mỗi origin một service worker', async ({ page, context, openGuest, signIn, baseURL }) => {
    await openGuest();
    await signIn();
    await controlled(page);
    const other = new URL(baseURL!);
    other.hostname = other.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
    const second = await context.newPage();
    await second.goto(new URL('/app/', other).href);
    await expect(second.getByTestId('conn-server')).toHaveAttribute('data-state', 'online');
    await expect(second.getByRole('link', { name: 'Đăng nhập', exact: true })).toBeVisible();
    await expect(second.getByTestId('logout')).toHaveCount(0);
    await controlled(second);
    const scopes = await second.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map(r => r.scope));
    expect(scopes).toEqual([new URL('/', other).href]);
    // Its own sign-in, then sign-out there: the first origin stays signed in.
    await second.getByRole('link', { name: 'Đăng nhập', exact: true }).click();
    await second.getByLabel('Tên đăng nhập').fill(OWNER.username);
    await second.getByLabel('Mật khẩu').fill(OWNER.password);
    await second.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await second.getByTestId('logout').click();
    await expect(second.getByRole('link', { name: 'Đăng nhập', exact: true })).toBeVisible();
    await second.close();
    await page.reload();
    await expect(page.getByTestId('logout')).toBeVisible();
  });
});
