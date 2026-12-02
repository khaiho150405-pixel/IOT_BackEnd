import { readFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { isDirectLocal, isProxiedHttps } from '../../auth/auth.guard';
import type { TlsMaterial } from '../../network/tls';

/** Runtime network facts shared by the page routes (filled in by main()). */
export const network: { tls?: TlsMaterial; httpsPort: number; mdnsName?: string } = { httpsPort: 3443 };

/** Folder with dashboard.html, mobile.html, trust.html and the web app build (public/app). */
export function publicDir(): string {
  return process.env.AIOT_PUBLIC_DIR || join(process.cwd(), 'public');
}

export type WebAppRoot = 'legacy' | 'app';
/**
 * WEB_APP_ROOT decides what /, /dashboard and /mobile open: the new app at /app/ (default)
 * or the two legacy pages (legacy, the way back). Read once at startup: switching needs one restart.
 */
export function webAppRoot(value = process.env.WEB_APP_ROOT): WebAppRoot {
  const mode = (value || 'app').trim().toLowerCase();
  if (mode !== 'legacy' && mode !== 'app') throw new Error('WEB_APP_ROOT must be legacy or app.');
  return mode;
}

/**
 * Browsers on other machines are sent to HTTPS so passwords never cross the LAN in clear
 * text. localhost stays on HTTP (already private), and so do /trust and /ca.crt, which
 * phones need before they trust the certificate. HTTPS_REDIRECT=false disables this.
 */
export function redirectToHttps(req: any, response: any): boolean {
  if (!network.tls || req.socket?.encrypted || isProxiedHttps(req) || isDirectLocal(req) || process.env.HTTPS_REDIRECT === 'false') return false;
  const host = String(req.hostname || req.headers?.host || '').split(':')[0];
  response.redirect(302, `https://${host}:${network.httpsPort}${req.originalUrl || req.url}`);
  return true;
}

/** Strict policy of the new app: no inline script, everything from this origin. */
export const APP_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; " +
  "img-src 'self' data: blob:; font-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; " +
  "frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

function securityHeaders(response: any) {
  response.setHeader('Content-Security-Policy', APP_CSP);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
}

async function sendIndex(response: any, root: string) {
  const index = join(root, 'index.html');
  securityHeaders(response);
  response.setHeader('Cache-Control', 'no-cache');
  if (!existsSync(index)) {
    response.status(503).type('html').send('<!doctype html><meta charset="utf-8"><title>AIoT</title>' +
      '<p>Chưa có bản build giao diện mới. Chạy <code>npm run build</code> ở thư mục gốc rồi tải lại.</p>');
    return;
  }
  response.type('html').send(await readFile(index, 'utf8'));
}

/**
 * GET /app/... : a file of the build when it exists, otherwise index.html (client routes).
 * Files under /app/assets/ carry a content hash and are cached for a year; everything else,
 * index.html included, is revalidated on each load. A missing file with an extension is 404
 * (never HTML in place of a script).
 */
export async function serveApp(req: any, response: any) {
  if (redirectToHttps(req, response)) return;
  const path: string = req.path || '/app';
  if (path === '/app') { response.redirect(301, '/app/'); return; }
  const root = resolve(publicDir(), 'app');
  let relative: string;
  try { relative = decodeURIComponent(path.slice('/app/'.length)); } catch { response.status(400).end(); return; }
  if (!relative || relative.endsWith('/')) return sendIndex(response, root);
  const file = resolve(root, relative);
  if (relative.includes('\0') || !file.startsWith(root + sep)) { response.status(404).end(); return; }
  if (existsSync(file) && statSync(file).isFile() && !file.endsWith(`${sep}index.html`)) {
    securityHeaders(response);
    const hashed = relative.startsWith('assets/');
    response.sendFile(file, { dotfiles: 'deny', lastModified: !hashed, cacheControl: false,
      headers: { 'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache' } });
    return;
  }
  if (/\.[A-Za-z0-9]{1,8}$/.test(relative) && !relative.endsWith('.html')) { response.status(404).end(); return; }
  return sendIndex(response, root);
}
