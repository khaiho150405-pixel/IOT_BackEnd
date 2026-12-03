import './pwa.css';
import { buttonVariants } from '../components/ui/button-variants';
import { watchForUpdate } from './update';

const CHECK_EVERY_MS = 30 * 60_000;

/** Manifest and home-screen icon links (kept here so index.html stays NF's). */
function addHeadLinks() {
  const links: Array<[string, string]> = [['manifest', '/manifest.webmanifest'], ['apple-touch-icon', '/icons/apple-touch-180.png']];
  for (const [rel, href] of links) {
    if (document.head.querySelector(`link[rel="${rel}"]`)) continue;
    const link = document.createElement('link');
    link.rel = rel;
    link.href = href;
    document.head.append(link);
  }
}

/** A plain DOM bar (outside React, which belongs to the app shell): "Có bản mới" + "Tải lại". */
export function showUpdateBar(apply: () => void) {
  if (document.getElementById('pwa-update')) return;
  const bar = document.createElement('div');
  bar.id = 'pwa-update';
  bar.className = 'pwa-update';
  bar.setAttribute('role', 'status');
  bar.dataset.testid = 'pwa-update';
  const text = document.createElement('span');
  text.textContent = 'Có bản mới của ứng dụng.';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `btn btn-primary ${buttonVariants({ size: 'sm' })}`;
  button.dataset.slot = 'button';
  button.textContent = 'Tải lại';
  button.addEventListener('click', () => { button.disabled = true; button.textContent = 'Đang tải lại…'; apply(); });
  bar.append(text, button);
  document.body.append(bar);
}

/**
 * Registers /sw.js (it caches only the app shell and public files, never /api) and watches for
 * a newer build. Needs a secure context: https, or http://localhost / 127.0.0.1.
 */
export function registerPwa(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  addHeadLinks();
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  void navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(registration => {
    watchForUpdate(registration, navigator.serviceWorker, showUpdateBar, () => window.location.reload());
    const check = () => { void registration.update().catch(() => undefined); };
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    setInterval(check, CHECK_EVERY_MS);
  }).catch(error => { console.warn('Service worker not registered:', (error as Error).message); });
}
