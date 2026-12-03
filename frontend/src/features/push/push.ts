/**
 * PS: what this browser can do with Web Push, and the small helpers around PushManager.
 * - 'ok': service worker + PushManager + Notification in a secure context;
 * - 'ios-install': iPhone/iPad in Safari: Push works only after "Thêm vào MH chính" (iOS 16.4+);
 * - 'unsupported' / 'insecure': no Push here; the in-app alert box still works.
 */
export type PushSupport = 'ok' | 'ios-install' | 'unsupported' | 'insecure';

export interface PushEnv {
  isSecureContext: boolean;
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
  standalone: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
}

export function browserPushEnv(): PushEnv {
  const nav = navigator as Navigator & { standalone?: boolean };
  let standalone = nav.standalone === true;
  try { standalone ||= window.matchMedia('(display-mode: standalone)').matches; } catch { /* old browser */ }
  return {
    isSecureContext: window.isSecureContext, userAgent: nav.userAgent, platform: nav.platform ?? '', maxTouchPoints: nav.maxTouchPoints ?? 0,
    standalone, hasServiceWorker: 'serviceWorker' in nav, hasPushManager: 'PushManager' in window, hasNotification: 'Notification' in window,
  };
}

export function isAppleMobile(env: PushEnv): boolean {
  // iPadOS 13+ says "Macintosh": a Mac with a touch screen is an iPad.
  return /iPhone|iPad|iPod/.test(env.userAgent) || (env.platform === 'MacIntel' && env.maxTouchPoints > 1);
}

export function pushSupport(env: PushEnv): PushSupport {
  if (!env.isSecureContext) return 'insecure';
  if (isAppleMobile(env) && !env.standalone) return 'ios-install';
  if (!env.hasServiceWorker || !env.hasPushManager || !env.hasNotification) return 'unsupported';
  return 'ok';
}

/** applicationServerKey from the base64url public key of GET /api/push/public-key. */
export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = (value + '='.repeat((4 - (value.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** Id of this browser's subscription on the server (not secret: useless without a session). */
const STORE_KEY = 'aiot-push-id';
export function savedSubscriptionId(): string | null {
  try { return localStorage.getItem(STORE_KEY); } catch { return null; }
}
export function saveSubscriptionId(id: string | null) {
  try { if (id) localStorage.setItem(STORE_KEY, id); else localStorage.removeItem(STORE_KEY); } catch { /* private mode */ }
}

/** The service worker registration, or null when none comes within `timeoutMs` (dev server, blocked SW). */
export async function readyRegistration(timeoutMs = 5000): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  return Promise.race([navigator.serviceWorker.ready, new Promise<null>(resolve => setTimeout(() => resolve(null), timeoutMs))]);
}
