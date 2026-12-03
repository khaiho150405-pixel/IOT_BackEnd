import { expect, OWNER, test } from './fixtures/test';
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test';
import { bigEnoughTargets, noHorizontalScroll } from './support/layout';
import { startPushServiceStub } from '../../backend/test/support/stubs/push-service';
import type { PushServiceStub, Subscriber } from '../../backend/test/support/stubs/push-service';

/**
 * PS: Web Push with a fake push service on 127.0.0.1 (accepted by the backend only because the e2e
 * backend runs with AIOT_E2E=1). Headless Chromium cannot reach a real push service, so the page's
 * PushManager hands out a subscription of the fake service (keys made by the test, which decrypts
 * what the backend sends). The service worker itself is the real /sw.js; its push event is fired
 * through DevTools (ServiceWorker.deliverPushMessage).
 */
let stub: PushServiceStub;
test.beforeAll(async () => { stub = await startPushServiceStub(); });
test.afterAll(async () => { await stub.close(); });

async function ownerToken(request: APIRequestContext) {
  const response = await request.post('/api/auth/login', { data: OWNER });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).accessToken as string;
}

async function setHold(request: APIRequestContext, holdSeconds: number) {
  const response = await request.post('/api/alerts/settings', { headers: { Authorization: `Bearer ${await ownerToken(request)}` }, data: { holdSeconds } });
  expect(response.ok(), await response.text()).toBe(true);
}

/** PushManager of this page returns the fake service's subscription (counts unsubscribe calls). */
async function fakePushManager(context: BrowserContext, phone: Subscriber) {
  await context.grantPermissions(['notifications']);
  await context.addInitScript(subscription => {
    const state = window as unknown as { pushUnsubscribed: number };
    state.pushUnsubscribed = 0;
    let current: PushSubscription | null = null;
    const fake = {
      endpoint: subscription.endpoint, expirationTime: null, options: { userVisibleOnly: true, applicationServerKey: null },
      getKey: () => null, toJSON: () => subscription,
      unsubscribe: async () => { state.pushUnsubscribed += 1; current = null; return true; },
    } as unknown as PushSubscription;
    // Headless Chromium (headless shell) always reports notifications as denied: play the "Cho phép" answer.
    Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'granted' });
    Notification.requestPermission = async () => 'granted';
    PushManager.prototype.subscribe = async () => { current = fake; return fake; };
    PushManager.prototype.getSubscription = async () => current;
  }, phone.json());
}

/** Waits (bounded) until /sw.js is active for this page. */
async function swReady(page: Page) {
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r?.active?.state ?? 'none')), { timeout: 20_000 }).toBe('activated');
}

async function enablePush(page: Page) {
  await swReady(page);
  await page.goto('/app/thong-bao');
  await expect(page.getByRole('heading', { name: 'Thông báo', level: 2 })).toBeVisible();
  await page.getByTestId('push-enable').click();
  await expect(page.getByTestId('push-state')).toHaveAttribute('data-state', 'on');
}

test.describe('Web Push', () => {
  test('khách thấy yêu cầu đăng nhập', async ({ page, openGuest }) => {
    await openGuest('/app/thong-bao');
    await expect(page.getByText('Cần đăng nhập')).toBeVisible();
  });

  test('phân biệt bị chặn và không hỗ trợ, có thể mở và thu hướng dẫn iPhone/iPad', async ({ page, openGuest, signIn }) => {
    await page.addInitScript(() => {
      if (location.search.includes('unsupported')) {
        Reflect.deleteProperty(window, 'PushManager');
      } else {
        Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'denied' });
      }
    });
    await openGuest();
    await signIn();
    await page.goto('/app/thong-bao');
    await expect(page.getByTestId('push-state')).toHaveText('Bị chặn');
    await expect(page.getByTestId('push-denied')).toHaveRole('alert');
    await expect(page.getByTestId('push-enable')).toBeDisabled();

    const guide = page.locator('details').filter({ hasText: 'Hướng dẫn trên iPhone/iPad' });
    const summary = guide.locator('summary');
    const steps = guide.locator('ol');
    const min = await page.evaluate(() => matchMedia('(max-width: 56.249rem), (pointer: coarse)').matches ? 44 : 32);
    expect((await summary.boundingBox())?.height).toBeGreaterThanOrEqual(min);
    await expect(steps).toBeHidden();
    await summary.click();
    await expect(steps).toBeVisible();
    await noHorizontalScroll(page);
    await summary.click();
    await expect(steps).toBeHidden();

    await page.goto('/app/thong-bao?browser=unsupported');
    await expect(page.getByTestId('push-state')).toHaveText('Không hỗ trợ');
    await expect(page.getByTestId('push-unsupported')).toBeVisible();
    await expect(page.getByTestId('push-enable')).toHaveCount(0);
  });

  test('bật thông báo; một cảnh báo tạo đúng một yêu cầu push mã hóa aes128gcm có VAPID, màn hình khóa chỉ "Có cảnh báo phòng"', async ({ page, context, sim, openGuest, signIn, shot, expectNoSeriousA11y }) => {
    test.setTimeout(90_000);
    const phone = stub.subscriber(`alert-${Date.now()}`);
    await fakePushManager(context, phone);
    await sim.sensor(30, 60);
    await setHold(page.request, 2);
    try {
      await openGuest();
      await signIn();
      await enablePush(page);
      await expect(page.getByTestId('push-state')).toHaveText('Đã bật');
      await expect(page.getByTestId('push-since')).toContainText('chưa gửi thông báo nào');
      await noHorizontalScroll(page);
      await bigEnoughTargets(page);
      await expect(page.locator('#main [style]')).toHaveCount(0);
      await expect(page.locator('#main')).not.toContainText(/\b(?:Online|Offline)\b/i);
      await expectNoSeriousA11y('thông báo');
      await shot('thong-bao');

      const before = stub.requests.filter(r => r.path === new URL(phone.endpoint).pathname).length;
      expect(before).toBe(0);
      await sim.sensor(36, 60);
      const mine = () => stub.requests.filter(r => r.path === new URL(phone.endpoint).pathname);
      await expect.poll(() => mine().length, { timeout: 20_000 }).toBe(1);
      // Still too hot for more reports: the same alert, no second push.
      await page.waitForTimeout(5_000);
      expect(mine().length).toBe(1);
      const [sent] = mine();
      expect(sent!.headers['content-encoding']).toBe('aes128gcm');
      expect(sent!.headers['content-type']).toBe('application/octet-stream');
      expect(Number(sent!.headers.ttl)).toBeGreaterThan(0);
      const { publicKey } = await (await page.request.get('/api/push/public-key', { headers: { Authorization: `Bearer ${await ownerToken(page.request)}` } })).json();
      expect(String(sent!.headers.authorization)).toMatch(new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${publicKey}$`));
      const message = JSON.parse(phone.decrypt(sent!.body));
      expect(message.title).toBe('Có cảnh báo phòng');
      // The tag is a random UUID (it may contain "36" by chance); the reading must not be in what the phone shows.
      const { tag, ...shown } = message as Record<string, unknown>;
      expect(tag).toMatch(/^alert-[0-9a-f-]+$/);
      expect(JSON.stringify(shown)).not.toContain('36');
      await page.reload();
      await expect(page.getByTestId('push-since')).toContainText('gửi được gần nhất');
    } finally {
      await sim.sensor(30, 60);
      await setHold(page.request, 60);
    }
    // Logout removes this sign-in's subscription (also keeps later specs free of it).
    await page.getByTestId('logout').click();
  });

  test('service worker hiện thông báo khi nhận sự kiện push (chỉ chữ chung, đường dẫn trong app)', async ({ page, context, openGuest }) => {
    await context.grantPermissions(['notifications']);
    await openGuest();
    await swReady(page);
    const cdp = await context.newCDPSession(page);
    const registrations: string[] = [];
    cdp.on('ServiceWorker.workerRegistrationUpdated', event => {
      for (const registration of event.registrations) if (!registration.isDeleted) registrations.push(registration.registrationId);
    });
    await cdp.send('ServiceWorker.enable');
    await expect.poll(() => registrations.length).toBeGreaterThan(0);
    // Record what the real /sw.js asks the browser to show (headless Chromium may not keep a notification list).
    const worker = context.serviceWorkers().find(w => w.url().endsWith('/sw.js')) ?? await context.waitForEvent('serviceworker');
    await worker.evaluate(() => {
      const scope = self as unknown as { shown: unknown[]; registration: ServiceWorkerRegistration };
      scope.shown = [];
      const original = scope.registration.showNotification.bind(scope.registration);
      scope.registration.showNotification = (title: string, options?: NotificationOptions) => {
        scope.shown.push({ title, body: options?.body, tag: options?.tag, url: (options?.data as { url?: string } | undefined)?.url });
        return original(title, options).catch(() => undefined);
      };
    });
    const shown = () => worker.evaluate(() => (self as unknown as { shown: unknown[] }).shown);
    const origin = new URL(page.url()).origin;
    await cdp.send('ServiceWorker.deliverPushMessage', { origin, registrationId: registrations.at(-1)!,
      data: JSON.stringify({ title: 'Có cảnh báo phòng', body: 'Mở ứng dụng để xem chi tiết.', url: '/app/canh-bao', tag: 'alert-e2e' }) });
    await expect.poll(shown).toEqual([{ title: 'Có cảnh báo phòng', body: 'Mở ứng dụng để xem chi tiết.', tag: 'alert-e2e', url: '/app/canh-bao' }]);
    // A payload that is not JSON, or one pointing elsewhere, still shows only the generic text and opens Cảnh báo.
    await cdp.send('ServiceWorker.deliverPushMessage', { origin, registrationId: registrations.at(-1)!, data: 'không phải JSON' });
    await cdp.send('ServiceWorker.deliverPushMessage', { origin, registrationId: registrations.at(-1)!, data: JSON.stringify({ url: 'https://evil.example/' }) });
    await expect.poll(async () => (await shown()).length).toBe(3);
    for (const item of (await shown()).slice(1)) expect(item).toMatchObject({ title: 'Có cảnh báo phòng', url: '/app/canh-bao' });
    await cdp.detach();
  });

  test('đăng xuất gỡ đăng ký: máy chủ không còn giữ, trình duyệt hủy đăng ký, cảnh báo sau đó không gửi tới', async ({ page, context, sim, openGuest, signIn }) => {
    test.setTimeout(90_000);
    const phone = stub.subscriber(`logout-${Date.now()}`);
    await fakePushManager(context, phone);
    await openGuest();
    await signIn();
    await enablePush(page);
    const id = await page.evaluate(() => localStorage.getItem('aiot-push-id'));
    expect(id).toBeTruthy();
    const token = await ownerToken(page.request);
    expect((await page.request.get(`/api/push/subscriptions/${id}`, { headers: { Authorization: `Bearer ${token}` } })).status()).toBe(200);

    await page.getByTestId('logout').click();
    // Guest view: the locked page offers its single "Đăng nhập" button (the top bar hides its own there).
    await expect(page.getByRole('heading', { name: 'Cần đăng nhập' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Đăng nhập', exact: true })).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => (window as unknown as { pushUnsubscribed: number }).pushUnsubscribed)).toBe(1);
    // The page shows the guest view before its logout request reaches the server: wait for that request.
    await expect.poll(async () => (await page.request.get(`/api/push/subscriptions/${id}`, { headers: { Authorization: `Bearer ${token}` } })).status()).toBe(404);
    expect(await page.evaluate(() => localStorage.getItem('aiot-push-id'))).toBeNull();

    // An alert after the logout reaches nobody through this subscription.
    await setHold(page.request, 2);
    try {
      await sim.sensor(30, 60);
      await sim.sensor(36, 60);
      await page.waitForTimeout(6_000);
      expect(stub.requests.filter(r => r.path === new URL(phone.endpoint).pathname)).toHaveLength(0);
    } finally {
      await sim.sensor(30, 60);
      await setHold(page.request, 60);
    }
  });
});
