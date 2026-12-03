/**
 * Permission matrix: every route (aliases included) × persona → expected HTTP status.
 * Personas (docs/web/SECURITY.md):
 *   anon    – visitor without an account (also the "khách" of the guest view)
 *   revoked – access token of a sign-in that logged out (and garbage tokens: same answer)
 *   account – an account created by the owner (role admin: since acb9690 there is one account type;
 *             old member/guest rows are converted at start-up, so those roles cannot sign in as such)
 *   owner   – the first account
 * `access` must equal the route's declaration (@Require action or @Public). A new route without a
 * row here, or a row without a route, turns test/security/matrix.test.ts red.
 *
 * Sample requests are chosen to have no lasting effect: an offline device ("desk"), unknown ids,
 * invalid bodies. A business answer (400/404/409) for an account still proves it passed the gate.
 */
export type Persona = 'anon' | 'revoked' | 'account' | 'owner';
export interface PersonaCtx { password: string; deviceId: string }
export interface MatrixRow {
  route: string;            // 'METHOD /path' exactly as declared (":param" kept)
  access: string;           // 'public' | 'authenticated' | Require action
  path?: string;            // concrete path to call (default: route path with :deviceId → desk, :id → nobody)
  body?: unknown | ((ctx: PersonaCtx) => unknown);
  /** Expected status per persona; an array means any of these. revoked defaults to anon. */
  expect: Partial<Record<Persona, number | number[]>> & { anon: number | number[]; account: number | number[]; owner?: number | number[] };
  /** Exists only when AIOT_E2E=1 (checked separately, not called here). */
  e2eOnly?: boolean;
}

const page = (status: number | number[]) => ({ anon: status, account: status });
const gated = (status: number | number[]) => ({ anon: 401, account: status });

export const MATRIX: MatrixRow[] = [
  // ---- pages, PWA files, public views
  { route: 'GET /health', access: 'public', expect: page(200) },
  { route: 'GET /', access: 'public', expect: page(302) },
  { route: 'GET /dashboard', access: 'public', expect: page(302) },          // WEB_APP_ROOT=app (default) → /app/
  { route: 'GET /mobile', access: 'public', expect: page(302) },
  { route: 'GET /trust', access: 'public', expect: page(200) },
  { route: 'GET /ca.crt', access: 'public', expect: page(404) },            // HTTPS off in this test
  { route: 'GET /api/network', access: 'public', expect: page(200) },
  { route: 'GET /manifest.webmanifest', access: 'public', expect: page(200) },
  { route: 'GET /sw.js', access: 'public', expect: page(200) },
  { route: 'GET /icons/:file', access: 'public', path: '/icons/icon-192.png', expect: page(200) },
  { route: 'GET /api/public/devices', access: 'public', expect: page(200) },
  { route: 'GET /api/public/mode', access: 'public', expect: page(200) },             // demo banner flag (npm run demo)
  { route: 'GET /app', access: 'public', expect: page(301) },
  { route: 'GET /app/*path', access: 'public', path: '/app/lich', expect: page([200, 503]) },  // 503 before the first build
  { route: 'POST /__test/clock', access: 'public', e2eOnly: true, expect: page(201) },

  // ---- token API (legacy pages, future apps)
  { route: 'GET /api/auth/status', access: 'public', expect: page(200) },
  { route: 'POST /api/auth/setup', access: 'public', body: {}, expect: page(409) },     // owner exists; tunnel → 403 (own test)
  { route: 'POST /api/auth/login', access: 'public', body: { username: 'matrix-nobody', password: 'wrong-password' }, expect: page(401) },
  { route: 'POST /api/auth/refresh', access: 'public', body: {}, expect: page(401) },
  { route: 'POST /api/auth/logout', access: 'public', body: {}, expect: page(201) },
  { route: 'GET /api/auth/me', access: 'authenticated', expect: gated(200) },
  { route: 'POST /api/auth/password', access: 'authenticated', body: (c: PersonaCtx) => ({ oldPassword: c.password, newPassword: 'short' }), expect: gated(400) },

  // ---- web session (cookie), Origin of this site sent like a browser would
  { route: 'POST /api/auth/web/login', access: 'public', body: { username: 'matrix-nobody', password: 'wrong-password' }, expect: page(401) },
  { route: 'POST /api/auth/web/refresh', access: 'public', expect: page(401) },         // no cookie
  { route: 'POST /api/auth/web/logout', access: 'public', expect: page(200) },

  // ---- devices and control (aliases of the legacy pages included)
  { route: 'GET /api/devices', access: 'authenticated', expect: gated(200) },
  { route: 'GET /api/dashboard/devices', access: 'authenticated', expect: gated(200) },
  { route: 'GET /api/mobile/devices', access: 'authenticated', expect: gated(200) },
  { route: 'GET /api/mobile/info', access: 'authenticated', expect: gated(200) },
  { route: 'POST /api/devices/:deviceId/led', access: 'device:control', body: { enabled: true }, expect: gated(404) },          // offline
  { route: 'POST /api/dashboard/devices/:deviceId/led', access: 'device:control', body: { enabled: true }, expect: gated(404) },
  { route: 'POST /api/mobile/devices/:deviceId/led', access: 'device:control', body: { enabled: true }, expect: gated(404) },
  { route: 'POST /api/devices/:deviceId/text', access: 'device:chat', body: { text: 'xin chào' }, expect: gated(404) },
  { route: 'POST /api/dashboard/devices/:deviceId/text', access: 'device:chat', body: { text: 'xin chào' }, expect: gated(404) },
  { route: 'POST /api/mobile/devices/:deviceId/text', access: 'device:chat', body: { text: 'xin chào' }, expect: gated(404) },
  { route: 'GET /api/devices/:deviceId/music/tracks', access: 'device:view', expect: gated(200) },
  // Without an Idempotency-Key the new music routes answer 400 after the gate: that proves the account passed it.
  { route: 'POST /api/devices/:deviceId/music/play', access: 'device:control', body: { trackId: 'khong-co' }, expect: gated(400) },
  { route: 'POST /api/devices/:deviceId/music/stop', access: 'device:control', body: {}, expect: gated(400) },
  // Timers and light schedules (HG): writes without an Idempotency-Key answer 400 after the gate.
  { route: 'GET /api/devices/:deviceId/timers', access: 'device:view', expect: gated(200) },
  { route: 'POST /api/devices/:deviceId/timers', access: 'device:control', body: { seconds: 60 }, expect: gated(400) },
  { route: 'DELETE /api/devices/:deviceId/timers/:timerId', access: 'device:control', path: '/api/devices/desk/timers/nobody', expect: gated(400) },
  { route: 'GET /api/devices/:deviceId/schedules', access: 'device:view', expect: gated(200) },
  { route: 'POST /api/devices/:deviceId/schedules', access: 'device:control', body: { time: '07:00', days: [1], action: 'led_on' }, expect: gated(400) },
  { route: 'PATCH /api/devices/:deviceId/schedules/:scheduleId', access: 'device:control', path: '/api/devices/desk/schedules/nobody', body: { version: 1 }, expect: gated(400) },
  { route: 'DELETE /api/devices/:deviceId/schedules/:scheduleId', access: 'device:control', path: '/api/devices/desk/schedules/nobody', expect: gated(400) },
  { route: 'GET /api/devices/:deviceId/history', access: 'device:view', expect: gated(200) },
  { route: 'GET /api/mobile/devices/:deviceId/history', access: 'device:view', expect: gated(200) },
  { route: 'GET /api/devices/:deviceId/history.csv', access: 'device:view', path: '/api/devices/desk/history.csv?range=7d', expect: gated(200) },   // MT
  { route: 'GET /api/devices/:deviceId/conversations', access: 'device:chat', path: '/api/devices/desk/conversations?limit=5', expect: gated(200) },   // HT
  { route: 'GET /api/devices/:deviceId/alerts', access: 'device:view', path: '/api/devices/desk/alerts?limit=5', expect: gated(200) },   // CB
  // If–then rules (LU): writes without an Idempotency-Key answer 400 after the gate.
  { route: 'GET /api/devices/:deviceId/rules', access: 'device:view', expect: gated(200) },
  { route: 'POST /api/devices/:deviceId/rules', access: 'device:control', body: { condition: { type: 'presence', to: 'offline' }, action: { type: 'notify', message: 'x' } }, expect: gated(400) },
  { route: 'PATCH /api/devices/:deviceId/rules/:ruleId', access: 'device:control', path: '/api/devices/desk/rules/nobody', body: { version: 1 }, expect: gated(400) },
  { route: 'DELETE /api/devices/:deviceId/rules/:ruleId', access: 'device:control', path: '/api/devices/desk/rules/nobody', expect: gated(400) },
  { route: 'PATCH /api/devices/:deviceId', access: 'device:manage', body: {}, expect: gated(200) },
  { route: 'GET /api/alerts/settings', access: 'authenticated', expect: gated(200) },
  { route: 'POST /api/alerts/settings', access: 'device:manage', body: {}, expect: gated(201) },
  { route: 'GET /api/live/events', access: 'authenticated', expect: gated(200) },
  { route: 'GET /api/push/public-key', access: 'authenticated', expect: gated(200) },   // PS
  // Invalid body (no endpoint) answers 400 after the gate; an Idempotency-Key is required too.
  { route: 'POST /api/push/subscriptions', access: 'authenticated', body: {}, expect: gated(400) },   // PS
  // Unknown id = another account's id: 404 for everyone signed in (own test: one account cannot remove another's).
  { route: 'GET /api/push/subscriptions/:id', access: 'authenticated', expect: gated(404) },   // PS
  { route: 'DELETE /api/push/subscriptions/:id', access: 'authenticated', expect: gated(400) },   // PS, no Idempotency-Key
  { route: 'GET /api/system/metrics', access: 'authenticated', expect: gated(200) },   // AI
  { route: 'GET /api/assistant/settings', access: 'authenticated', expect: gated(200) },   // AI
  // Without an Idempotency-Key the PATCH answers 400 after the gate: that proves the account passed it.
  { route: 'PATCH /api/assistant/settings', access: 'device:manage', body: { version: 0 }, expect: gated(400) },   // AI

  // ---- accounts, rooms, audit
  { route: 'GET /api/users', access: 'user:manage', expect: gated(200) },
  { route: 'POST /api/users', access: 'user:manage', body: {}, expect: gated(400) },
  { route: 'PATCH /api/users/:id', access: 'user:manage', body: {}, expect: gated(404) },
  { route: 'DELETE /api/users/:id', access: 'user:manage', expect: gated(404) },
  { route: 'GET /api/rooms', access: 'authenticated', expect: gated(200) },
  { route: 'POST /api/rooms', access: 'device:manage', body: { name: '' }, expect: gated(400) },
  { route: 'DELETE /api/rooms/:id', access: 'device:manage', expect: gated(200) },
  { route: 'GET /api/audit', access: 'audit:view', expect: gated(200) },
  // Nhật ký (LG): role owner only. Visitors (khách) and revoked tokens 401, other accounts (admin) 403. Unknown file = 404 for the owner.
  { route: 'GET /api/logs', access: 'audit:view', path: '/api/logs?tab=actions&limit=5', expect: { anon: 401, account: 403, owner: 200 } },
  { route: 'GET /api/logs.csv', access: 'audit:view', path: '/api/logs.csv?tab=system', expect: { anon: 401, account: 403, owner: 200 } },
  { route: 'GET /api/logs/meta', access: 'audit:view', expect: { anon: 401, account: 403, owner: 200 } },
  { route: 'GET /api/logs/files/:name', access: 'audit:view', path: '/api/logs/files/khong-co.log', expect: { anon: 401, account: 403, owner: 404 } },
];

/** WebSocket channels × persona (asserted in matrix.test.ts). */
export const WS_MATRIX = {
  '/api/live': {
    anon: 'no hello: closed 4401 after 5 s; {type:"guest"}: public view (allowed keys only), never owner events',
    revoked: 'auth_failed then closed 4401',
    account: 'ready + full view + owner events except log.line (Nhật ký: role owner only); logout of that sign-in closes 4401',
    owner: 'same as account, plus log.line notices',
    foreignOrigin: 'upgrade refused with 403',
  },
  '/aiot': { withoutDeviceToken: '401 at the upgrade', withDeviceToken: 'hello accepted (no Origin check: ESP32)' },
} as const;
