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
    PushManager.prototype.subscribe = async () => { current = fake; return fake; };
    PushManager.prototype.getSubscription = async () => current;
  }, phone.json());
}

async function enablePush(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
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
      await expect(page.getByTestId('push-since')).toContainText('chưa gửi thông báo nào');
      await noHorizontalScroll(page);
      await bigEnoughTargets(page);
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
      expect(JSON.stringify(message)).not.toContain('36');
      await page.reload();
      await expect(page.getByTestId('push-since')).toContainText('gửi được gần nhất');
    } finally {
      await sim.sensor(30, 60);
      await setHold(page.request, 60);
    }
    // Logout removes this sign-in's subscription (also keeps later specs free of it).
    await page.getByTestId('logout').click();
  });

  test('service worker hiện thông báo khi nhận sự kiện push, bấm thì mở màn Cảnh báo', async ({ page, context, openGuest }) => {
    await context.grantPermissions(['notifications']);
    await openGuest();
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    const cdp = await context.newCDPSession(page);
    const registrations: string[] = [];
    cdp.on('ServiceWorker.workerRegistrationUpdated', event => {
      for (const registration of event.registrations) if (!registration.isDeleted) registrations.push(registration.registrationId);
    });
    await cdp.send('ServiceWorker.enable');
    await expect.poll(() => registrations.length).toBeGreaterThan(0);
    const origin = new URL(page.url()).origin;
    await cdp.send('ServiceWorker.deliverPushMessage', { origin, registrationId: registrations.at(-1)!,
      data: JSON.stringify({ title: 'Có cảnh báo phòng', body: 'Mở ứng dụng để xem chi tiết.', url: '/app/canh-bao', tag: 'alert-e2e' }) });
    const shown = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications())
      .map(n => ({ title: n.title, body: n.body, tag: n.tag, url: (n.data as { url?: string } | null)?.url })));
    await expect.poll(shown).toEqual([{ title: 'Có cảnh báo phòng', body: 'Mở ứng dụng để xem chi tiết.', tag: 'alert-e2e', url: '/app/canh-bao' }]);
    // A payload that is not JSON still shows only the generic text.
    await cdp.send('ServiceWorker.deliverPushMessage', { origin, registrationId: registrations.at(-1)!, data: 'không phải JSON' });
    await expect.poll(async () => (await shown()).map(n => n.title)).toContain('Có cảnh báo phòng');
    expect((await shown()).every(n => n.title === 'Có cảnh báo phòng')).toBe(true);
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
    await expect(page.getByRole('link', { name: 'Đăng nhập', exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as unknown as { pushUnsubscribed: number }).pushUnsubscribed)).toBe(1);
    expect((await page.request.get(`/api/push/subscriptions/${id}`, { headers: { Authorization: `Bearer ${token}` } })).status()).toBe(404);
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
