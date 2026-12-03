import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { jsonResponse, setup } from '../control/test-utils';
import { PushPage } from './PushPage';
import { base64UrlToBytes, pushSupport } from './push';
import type { PushEnv } from './push';

const env = (patch: Partial<PushEnv> = {}): PushEnv => ({
  isSecureContext: true, userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131', platform: 'Linux armv8l', maxTouchPoints: 5,
  standalone: false, hasServiceWorker: true, hasPushManager: true, hasNotification: true, ...patch,
});
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1';

describe('push support', () => {
  it('tells Android/desktop, iPhone in Safari, installed iPhone app, unsupported and http apart', () => {
    expect(pushSupport(env())).toBe('ok');
    expect(pushSupport(env({ userAgent: IPHONE, platform: 'iPhone' }))).toBe('ios-install');
    expect(pushSupport(env({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 }))).toBe('ios-install');
    expect(pushSupport(env({ userAgent: IPHONE, platform: 'iPhone', standalone: true }))).toBe('ok');
    expect(pushSupport(env({ hasPushManager: false }))).toBe('unsupported');
    expect(pushSupport(env({ isSecureContext: false }))).toBe('insecure');
  });

  it('decodes the base64url VAPID key', () => {
    expect([...base64UrlToBytes('AQID_-8')]).toEqual([1, 2, 3, 255, 239]);
  });
});

interface Fakes { subscribe: ReturnType<typeof vi.fn>; unsubscribe: ReturnType<typeof vi.fn>; permission: NotificationPermission }

/** A browser that supports Push: secure context, Notification, PushManager, a ready service worker. */
function pushBrowser(permission: NotificationPermission = 'default', answer: NotificationPermission = 'granted'): Fakes {
  const unsubscribe = vi.fn(async () => true);
  let current: unknown = null;
  const subscription = { unsubscribe, toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', expirationTime: null, keys: { p256dh: 'p', auth: 'a' } }) };
  const subscribe = vi.fn(async () => { current = subscription; return subscription; });
  const registration = { pushManager: { getSubscription: async () => current, subscribe } };
  const fakes: Fakes = { subscribe, unsubscribe, permission };
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('PushManager', function PushManager() {});
  vi.stubGlobal('Notification', { get permission() { return fakes.permission; }, requestPermission: vi.fn(async () => { fakes.permission = answer; return answer; }) });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready: Promise.resolve(registration) } });
  return fakes;
}

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  localStorage.clear();
});

describe('PushPage', () => {
  it('without Push support the in-app alert box is still offered', async () => {
    vi.stubGlobal('isSecureContext', false);
    const ctx = setup();
    ctx.renderUi(<PushPage />);
    expect(screen.getByTestId('push-unsupported').textContent).toContain('HTTPS');
    expect(screen.queryByTestId('push-enable')).toBeNull();
    expect(screen.getByTestId('push-alerts-link').getAttribute('href')).toBe('/canh-bao');
  });

  it('"Bật thông báo": asks permission, subscribes with the server key, saves; the answer id is kept, not the endpoint', async () => {
    const fakes = pushBrowser();
    let posted: unknown;
    const ctx = setup({ fetch: (path, init) => {
      if (path === '/api/push/public-key') return jsonResponse(200, { publicKey: 'AQID' });
      if (path === '/api/push/subscriptions' && init.method === 'POST') { posted = JSON.parse(String(init.body)); return jsonResponse(201, { id: 's-1', status: 'active', createdAt: '2026-12-03T01:00:00.000Z', lastSuccessAt: null }); }
      return jsonResponse(404, { code: 'NOT_FOUND' });
    } });
    ctx.renderUi(<PushPage />);
    fireEvent.click(await screen.findByTestId('push-enable'));
    await waitFor(() => expect(screen.getByTestId('push-state').dataset.state).toBe('on'));
    expect(fakes.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes('AQID') });
    expect(posted).toEqual({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', expirationTime: null, keys: { p256dh: 'p', auth: 'a' } });
    const post = ctx.calls.find(call => call.path === '/api/push/subscriptions')!;
    expect((post.init.headers as Record<string, string>)['Idempotency-Key']).toBeTruthy();
    expect(localStorage.getItem('aiot-push-id')).toBe('s-1');
    expect(screen.getByTestId('push-since').textContent).toContain('chưa gửi thông báo nào');
  });

  it('permission refused: explains how to allow it, nothing is sent', async () => {
    pushBrowser('default', 'denied');
    const ctx = setup();
    ctx.renderUi(<PushPage />);
    fireEvent.click(await screen.findByTestId('push-enable'));
    expect(await screen.findByTestId('push-denied')).toBeTruthy();
    expect(screen.getByTestId('push-state').dataset.state).toBe('denied');
    expect(ctx.calls.some(call => call.path.startsWith('/api/push/subscriptions'))).toBe(false);
  });

  it('a subscription removed on the server (logout elsewhere, 410) shows "Chưa bật"; logout here unsubscribes the browser', async () => {
    const fakes = pushBrowser('granted');
    localStorage.setItem('aiot-push-id', 'gone');
    const ctx = setup({ fetch: () => jsonResponse(404, { code: 'NOT_FOUND', message: 'Không có đăng ký này.' }) });
    ctx.renderUi(<PushPage />);
    await waitFor(() => expect(screen.getByTestId('push-state').dataset.state).toBe('off'));
    expect(localStorage.getItem('aiot-push-id')).toBeNull();

    const registration = await (navigator.serviceWorker as unknown as { ready: Promise<{ pushManager: { subscribe(): Promise<unknown> } }> }).ready;
    await registration.pushManager.subscribe();
    act(() => { ctx.session.set(null); });
    await waitFor(() => expect(fakes.unsubscribe).toHaveBeenCalled());
  });
});
