<!-- BACKEND:BEGIN (gói NB). Phần frontend của NF nằm giữa FRONTEND:BEGIN/END; hai bên không sửa phần của nhau. -->
# Backend

Mọi đường dẫn tính từ `backend/`. Đặt `NPM_CONFIG_CACHE` vào ổ F như PLAN mục 3.

## Lệnh

| Lệnh | Việc |
|---|---|
| `npm run check` (thư mục gốc) | lint → typecheck → unit backend → unit frontend → build → `check:public` → e2e backend → e2e frontend `--project=390`. `check:full` chạy e2e 3 kích thước. Tùy chọn `--skip-e2e`, `--only=lint,unit`, `--keep-going`. Đặt `AIOT_E2E_LOCK=<thư mục khóa>` để bước e2e tự lấy và gỡ khóa chung (mkdir). |
| `npm run lint` · `typecheck` · `test` · `test:e2e` | ESLint (`../scripts/eslint.backend.mjs`, chỉ code mới; code cũ nằm trong `LEGACY`) · `tsc --noEmit` · `node:test` cho `test/**/*.test.ts` · `test/e2e/*.e2e.ts` |
| `npm run sim:esp32 -- --url ws://127.0.0.1:<PORT>/aiot --token <DEVICE_TOKEN>` | ESP32 giả lập chạy tay (`--ack ok\|slow\|drop\|mismatch`) |
| `npm run e2e:server -- --port <P> --control-port <C>` | Backend cô lập cho e2e (xem cuối mục) |

## Thêm code cho một gói

- **Module:** điền `src/web/<feature>/<feature>.module.ts` (stub có sẵn, đã đăng ký trong `src/web/index.ts`). Không sửa `main.ts`, `index.ts`. Dịch vụ cũ (`AuthService`, `AiotGateway`, `AiotService`, `DevicesService`, `SensorMonitor`, `LiveHub`, `HistoryStore`, `AiotMqttService`) và dịch vụ web (`DatabaseService`, `IdempotencyStore`, `LiveEvents`, `WebClock`) là global: inject bằng `@Inject(X)` (tsx không phát metadata kiểu).
- **Quyền:** mỗi route có `@Require('authenticated' | 'device:view' | 'device:control' | 'device:chat' | 'device:manage', 'deviceId'?)` hoặc `@Public()` (`src/web/security/security.ts`). BM kiểm kê route theo hai dấu này.
- **Bảng:** thực thể ở `src/web/<feature>/entities.ts` (`export function entities(postgres: boolean): EntitySchema[]`), migration ở `src/web/db/migrations/NNNN_ten.ts` (`export const migration: WebMigration = { id: 'NNNN_ten', async up(q) {...} }`), số theo khoảng của gói (PLAN 3.4). Cả hai được tìm theo tên tệp, không có danh sách chung. Viết DDL đúng như TypeORM sinh: `test/web/migrations.test.ts` đỏ nếu `synchronize` còn muốn đổi gì.
- **CSDL:** `DatabaseService.dataSource()` (một DataSource duy nhất, không mở sql.js thứ hai), `dataDir()` (thư mục dữ liệu; `undefined` khi chạy bộ nhớ hoặc PostgreSQL).

## SQLite và migration

- SQLite: `synchronize: false`. `AuthService.ready()` gọi `runWebMigrations` ngay sau khi mở DB, trước mọi truy vấn khác (sửa ngoài danh sách NB, điều phối đã duyệt). Bảng `web_migrations(id, appliedAt)`. `0001_baseline` đúng DDL mà `synchronize` tạo ở `acb9690` (`IF NOT EXISTS`); `0002_idempotency`.
- Có migration chờ trên tệp đã có dữ liệu thì chép tệp thành `aiot.sqlite.bak-<YYYYMMDDTHHMMSSZ>` trước. Mỗi migration chạy trong transaction cùng dòng `web_migrations`; lỗi thì rollback và báo đường dẫn bản sao.
- PostgreSQL: giữ `synchronize: true`, đăng ký thêm thực thể web; chỉ có test schema (không có máy chủ PostgreSQL).

## Lỗi

Thân lỗi `{ statusCode, message, code, ...extra }` (giữ thân Nest cũ, thêm `code`). Ném `new WebError(code, message, extra?)` hoặc `dependencyUnavailable('ollama'|'bridge'|'gemini'|'tts', message)`. Mã: `VALIDATION` 400 · `UNAUTHENTICATED` 401 · `FORBIDDEN` 403 · `NOT_FOUND`, `DEVICE_OFFLINE` 404 · `DEVICE_BUSY`, `VERSION_CONFLICT`, `REQUEST_IN_PROGRESS`, `CONFLICT` 409 · `RATE_LIMITED` 429 · `INTERNAL` 500 · `TURN_FAILED` 502 · `DEPENDENCY_UNAVAILABLE` 503 (kèm `dependency`) · `ACK_TIMEOUT` 504. Lỗi Nest thiếu `code` được gán theo mã trạng thái; lỗi lạ trả 500 `INTERNAL` và không lộ chi tiết. `deviceError()` (`src/web/errors.ts`) đổi lỗi gateway; LED mất ACK nay trả 504 `ACK_TIMEOUT` (trước là 500).

## Chống gửi trùng

`@Idempotent({ required: true })` cho route mới (thiếu header → 400), `@Idempotent()` cho route cũ (header tùy chọn). Không dùng với handler `@Res()`. Header `Idempotency-Key`: 8–128 ký tự `[A-Za-z0-9_-]` (UUID). Phạm vi: người dùng + `METHOD path` + khóa. Cùng khóa: trả kết quả đã lưu kèm `Idempotent-Replayed: true`. Đang chạy: 409 `REQUEST_IN_PROGRESS`. Cùng khóa khác thân: 400. Giữ kết quả < 500 trong 24 giờ; 5xx hoặc tiến trình chết giữa chừng thì bỏ khóa (thử lại sẽ chạy lại, nên lệnh phải là "đặt trạng thái đích").

## Live

- `/api/live` giữ giao thức cũ. `ready` của chủ thêm `cursor`. Chủ nhận `{ type: 'event', event: { type, eventId, deviceId, at, refId? } }`; khách không bao giờ nhận. Phát bằng `liveEvents.publish({ type, deviceId, refId })` với loại `conversation.created`, `schedule.changed`, `schedule.ran`, `alert.opened`, `alert.closed`, `rule.ran`, `settings.changed`; `deviceId: null` gửi mọi chủ.
- `GET /api/live/events?after=<eventId>` (cần đăng nhập) → `{ reset: false, events, cursor }`. Không có `after`, cursor của lần chạy server khác, hoặc cũ hơn bộ đệm 500 sự kiện → `{ reset: true, events: [], cursor }`: tải lại snapshot rồi đi tiếp từ `cursor` (khớp `src/api/live.ts` của NF).
- Trạng thái thiết bị cho UI lấy từ snapshot: `connected`, `sensor.receivedAt` (= `lastSampleAt`). DK thêm chẩn đoán.

## Trang và `/app/`

- `/app/*`: tệp trong `public/app` (thư mục `AIOT_PUBLIC_DIR`, mặc định `<cwd>/public`). `assets/*` cache một năm `immutable`; tệp khác và `index.html` `no-cache`. Đường dẫn không có tệp → `index.html`; tệp có đuôi mà thiếu → 404; chưa build → 503. CSP của `/app/`: `script-src 'self'` (không inline), `style-src 'self' 'unsafe-inline'`, `connect-src 'self'`.
- `WEB_APP_ROOT=app|legacy` (mặc định `app` từ G1; trước đó `legacy`, đọc lúc khởi động; giá trị khác làm backend dừng). Với `app`, `/`, `/dashboard`, `/mobile` chuyển 302 tới `/app/`. `/sw.js`, manifest, `/trust`, `/ca.crt`, icon và alias API giữ nguyên.
- `cookie-parser` đã gắn trong `main.ts`.

## Phiên web và quyền (BM, chi tiết ở `docs/web/SECURITY.md`)

- `POST /api/auth/web/login | refresh | logout`: refresh token chỉ trong cookie `__Secure-aiot_rt` (HttpOnly, Secure, SameSite=Strict, Path=/api/auth/web); access token 15 phút trong thân, app giữ trong bộ nhớ; tải lại trang thì `frontend/src/api/session.ts` tự gọi `web/refresh` (thay cho ghi chú "tải lại là đăng nhập lại" ở mục Frontend). Cookie Secure hoạt động trên `http://127.0.0.1`/`localhost` (ngữ cảnh an toàn), không có cờ riêng cho e2e.
- Endpoint cookie cần `Origin` đúng trang đang phục vụ (403 `FORBIDDEN` nếu không); `/api/live` từ chối Origin lạ bằng 403 lúc upgrade; `WEB_ALLOWED_ORIGINS` cho Vite dev.
- Đăng xuất thu hồi cả họ phiên: access token đó nhận 401, live của nó đóng 4401, `LogoutHooks` chạy (PS đăng ký gỡ Push; app gửi `pushEndpoint` trong thân logout).
- Route mới: `@Require`/`@Public` và một dòng trong `backend/test/security/matrix.ts`, nếu không `npm run check` đỏ.

## Đồng hồ e2e

Lịch, luật, cảnh báo dùng `WebClock.now()` thay `Date.now()` và kiểm việc đến hạn bằng vòng lặp ngắn, không dùng `setTimeout` dài. Chỉ khi `AIOT_E2E=1` mới có `POST /__test/clock` `{ at?: ISO|ms, advanceMs?, reset? }` → `{ now, offsetMs }`, và chỉ nhận yêu cầu gõ trực tiếp trên localhost.

## Demo: `scripts/demo-server.mjs` (gói HD)

- `npm run demo` (gốc) → `scripts/demo.mjs` → `startDemo({ port, httpsPort, dataDir, host, reset })` của `backend/scripts/demo-server.mjs`. Dùng lại `baseEnv`, `loadTs`, `waitHealthy` và watchdog/IPC `shutdown` của `e2e-server.mjs`, `Esp32Sim` và hai stub. Không đặt `AIOT_E2E` (không có `/__test/*`, không nhận dịch vụ push trên localhost); đặt `AIOT_DEMO=1`, `MQTT_ENABLED=false`, `ALERT_HOLD_S=15`, chủ `demo` / `demo1234` qua `OWNER_USERNAME/OWNER_PASSWORD` (chỉ dùng khi database chưa có tài khoản).
- `src/web/demo/`: `isDemoMode()` (cờ + thư mục `.demo`), `DemoSeeder` (dữ liệu mẫu của `seed.ts` khi database demo chưa có hội thoại và cảm biến của `DEMO:00:00:00:00:01`; hẹn giờ mỗi lần chạy), `GET /api/public/mode` (`@Public`, trả đúng `{ demo }`). Frontend: `src/app/demo.tsx` (`DemoBanner` trong `Layout`, gợi ý tài khoản ở `LoginPage`).
- `scripts/build-if-stale.mjs`: build khi bản build cũ hơn mã nguồn; dùng bởi `demo.mjs` (frontend) và `Khoi-dong-AIoT.bat` (`--install --backend`).

## E2E: `scripts/e2e-server.mjs`

- Chạy `src/main.ts` qua tsx trong thư mục riêng `backend/.e2e/run-*` (DB, TLS, `.cache`, thư viện nhạc giả `chuong-thu`, `nhac-nen`). `DOTENV_CONFIG_PATH` trỏ tệp rỗng, env chỉ giữ biến hệ điều hành: không đọc `backend/.env` hay `backend/data/`. `PORT` cố định được (`--port`, `AIOT_E2E_PORT`), `HTTPS_PORT`, `MQTT_PORT` luôn ngẫu nhiên; `MDNS_ENABLED=false`, `AIOT_E2E=1`, chủ giả `chu-e2e` / `mat-khau-e2e-123`, `DEVICE_TOKEN` ngẫu nhiên, Ollama và bridge giả. Backend tự thoát khi e2e-server chết; thư mục chạy bị xóa khi dừng (hoặc ở lần chạy sau).
- **Thư viện:** `startE2eServer({ webAppRoot: 'app', env: {...} })` → `baseUrl`, `liveWsUrl`, `owner`, `login()`, `sim`, `ollama.configure()`, `bridge.configure()`, `restart({ webAppRoot?, env? })` (giữ DB, cổng, giả lập), `stop()`.
- **CLI (Playwright):** `node backend/scripts/e2e-server.mjs --port <P> --control-port <C> [--web-app-root app] [--no-sim] [--info-file f.json] [--log]` in một dòng `AIOT_E2E_READY {"baseUrl","controlUrl","deviceId","owner",...}` khi sẵn sàng (có thể chờ `http://127.0.0.1:<P>/health`). Dừng bằng SIGINT/SIGTERM hoặc `POST /stop`.
- **API điều khiển** `http://127.0.0.1:<C>` (POST, JSON): `GET /info` · `/sim/connect` · `/sim/close` (đóng bình thường) · `/sim/freeze` (ngừng gửi và pong, socket vẫn mở) · `/sim/reboot {resetReason}` (uptime về 0) · `/sim/reconnect` (uptime tăng tiếp) · `/sim/ack {mode: ok|slow|drop|mismatch, delayMs}` · `/sim/sensor {temperature, humidity, valid}` · `/sim/speak` (lượt giọng nói, thiết bị bận) · `/ollama {delayMs, fail, down}` · `/bridge {transcript, delayMs, fail, down}` · `/restart {webAppRoot, env}`.
- **Giả lập** `test/support/esp32-sim.ts` (`Esp32Sim`): giao thức firmware (hello; `sensor` ~2 s có `rssi`, `uptime_ms`, `reset_reason`; `ack`, `playback_done`, `error`), tràn `millis` (`uptimeStartMs`), firmware cũ (`resetReason: null`), chuỗi cảm biến (`sensors`, `queueSensors`). Stub: `test/support/stubs/ollama.ts` (bật/tắt đèn, mấy giờ, phát/dừng nhạc), `voice-bridge.ts`.
<!-- BACKEND:END -->

<!-- FRONTEND:BEGIN (gói NF). Phần backend của NB nằm ngoài hai dấu này; hai bên không sửa phần của nhau. -->
# Frontend

Dành cho worker các gói sau. Mọi đường dẫn tính từ `frontend/`. Chạy lệnh với `NPM_CONFIG_CACHE` và `PLAYWRIGHT_BROWSERS_PATH` trỏ vào ổ F (xem PLAN mục 3).

## Lệnh

| Lệnh | Việc |
|---|---|
| `npm run lint` · `typecheck` · `test` | ESLint · `tsc --noEmit` · Vitest (jsdom) |
| `npm run build` | Build ra `../backend/public/app/` (`base: '/app/'`, bỏ qua trong git) |
| `npm run e2e` | Playwright ở 3 project tên `360`, `390`, `1440`. Một kích thước: `npm run e2e -- --project=390` |
| `npm run dev` | Vite ở 5173, proxy `/api` tới backend cổng 3000 (chỉ dùng tay) |

`npm run check` ở thư mục gốc (NB) gọi lần lượt `lint`, `typecheck`, `test`, `build`, `e2e` của `frontend/`.

## Thêm màn vào một feature

Mỗi feature có hai file đã tạo sẵn (stub rỗng); chỉ sửa hai file này, không sửa `src/app/*`:

```ts
// src/features/<feature>/nav.ts
export const navItems: NavItem[] = [
  { id: 'schedules', label: 'Hẹn giờ', path: '/lich', icon: '◷', tab: 'schedule', order: 20 },
];
// src/features/<feature>/routes.tsx
export const routes: FeatureRoute[] = [
  { path: '/lich', element: <SchedulesPage />, requiresLogin: true },
];
```

- Kiểu `NavItem`, `FeatureRoute` nằm ở `src/app/featureTypes.ts`. Đường dẫn là tuyệt đối dưới `/app` (router có `basename`).
- `tab`: `room` · `schedule` · `history` · `more`. Điện thoại có 4 tab Phòng, Lịch, Lịch sử, Thêm; tab chỉ hiện khi có mục thuộc nó (Phòng và Thêm luôn hiện). Tab trỏ tới mục có `order` nhỏ nhất. Mục `tab: 'more'` nằm trong trang `/them`. PC liệt kê mọi mục ở thanh bên, xếp theo `order`.
- `requiresLogin: true`: khách thấy trạng thái "Cần đăng nhập" kèm nút đăng nhập.
- **Màn Phòng:** DK đăng ký route `path: '/'`. Khi có route `/`, app tự bỏ màn Tổng quan tạm của NF (`OverviewPage`).
- Đường dẫn dành riêng: `/dang-nhap`, `/them`.

## Dữ liệu và lệnh

Lấy qua hook trong `src/api/services.tsx` (không tự `fetch`, không tự mở WebSocket):

| Hook | Trả về |
|---|---|
| `useSession()` | `{ user, signedIn, session }`; `session.logout()` |
| `useDevices()` | `{ devices, primary, live }`; `devices === null` nghĩa là chưa có snapshot |
| `useConnection()` | `{ server: online\|reconnecting\|offline, device: { state: online\|offline\|unknown, lastSampleAt } }` |
| `useHttp()` | `Http` (`get`, `send`, `command`, `fetchRaw` cho CSV/blob) |
| `useServices().live` | `onEvent(handler)`, `onReset(handler)` (sự kiện live, xem dưới) |
| `useToast()` | `push('ok' \| 'warn' \| 'err', text)` |

**`device.state`** là `unknown` (không phải `offline`) khi trình duyệt không có dữ liệu mới hơn 15 giây hoặc không tới được máy chủ.

**Lệnh thay đổi** đi qua `useCommand(http)` (hoặc `http.command(spec, onState)`), không bao giờ `http.send` trực tiếp:

```ts
const cmd = useCommand<Device>(http);
await cmd.run({ path: `/api/devices/${id}/led`, body: { enabled: true },
                reconcile: async () => (await readLed()) === true });
// cmd.state: null | 'sending' | 'confirmed' | 'failed' | 'unconfirmed' | 'not-sent'
```

- Mỗi lần `run` là một thao tác mới với `Idempotency-Key` riêng (UUID); khi đang `sending`, lần `run` thứ hai bị từ chối.
- `not-sent`: trình duyệt offline hoặc máy chủ đã biết là mất, **không gửi gì**. `unconfirmed`: đã gửi nhưng mất phản hồi, hoặc `ACK_TIMEOUT`; nếu có `reconcile` thì tra lại, khớp thì thành `confirmed`. Lệnh không bao giờ tự gửi lại. Riêng 401 thì làm mới token rồi gửi lại **một** lần cùng khóa (lần đầu bị từ chối trước khi chạy).
- Lỗi ánh xạ theo `code` của PLAN 3.2 (`ApiError.code`, `ApiError.userMessage` tiếng Việt); endpoint cũ chưa có `code` thì suy từ mã trạng thái. Thêm tiếng Việt cho mã mới ở `src/api/errors.ts`.
- Hiển thị trạng thái bằng `<StatusBadge kind={state} />` (✓ Đã xác nhận · … Đang gửi · ! Chưa xác nhận · × Lỗi · ○ Offline · – Chưa gửi).

**Live** (`src/api/live.ts`): WebSocket `/api/live` (wss khi trang là https); bản tin đầu `{type:'auth', token}` hoặc `{type:'guest'}`. Nối lại sau 1 s, 2 s, 4 s … tối đa 15 s (± 20%). Trong lúc socket đứt đọc HTTP mỗi 5 s (`/api/devices` hoặc `/api/public/devices`). Dữ liệu live đến sau thắng snapshot HTTP đến trễ. Chủ: sau `ready` client lấy cursor bằng `GET /api/live/events` (không `after`), sau mỗi lần nối lại gọi `GET /api/live/events?after=<eventId>`: trả `{ reset:false, events }` thì phát từng sự kiện qua `live.onEvent`; trả `{ reset:true, cursor }` thì tải lại snapshot và gọi `live.onReset` (màn tự tải lại danh sách của mình). Sự kiện trùng `eventId` bị bỏ.

**Phiên** (`src/api/session.ts`): token chỉ ở bộ nhớ; tải lại trang là đăng nhập lại (tạm, BM đổi sang cookie). Một lần refresh dùng chung cho mọi yêu cầu đồng thời; refresh bị từ chối (401) thì phiên kết thúc, lỗi mạng thì giữ phiên. BM chỉ đổi phần bên trong, giữ nguyên `SessionApi`. Đăng xuất hoặc đổi tài khoản: live xóa snapshot riêng tư, đóng socket, nối lại làm khách.

## Giao diện chung (`src/ui`)

`Button`/`LinkButton` (≥ 44 × 44 px), `StatusBadge`, `ScreenState` (bốn trạng thái: `loading`, `empty`, `disconnected`, `forbidden`), `ConnBanner`/`ConnectionPills`, `ToastProvider`/`useToast`, định dạng giờ/số tiếng Việt (`formatTime`, `formatNumber`, ...). Màu và cỡ chữ lấy từ biến CSS trong `src/styles/tokens.css` (sáng/tối theo hệ thống, một màu nhấn); không viết màu cứng, không tải font ngoài. Mọi màn xử lý đủ bốn trạng thái; mỗi trạng thái kèm biểu tượng và chữ.

**Mã test cố định:** `conn-server` và `conn-device` (kèm `data-state`), `logout`. Các mã còn lại ở PLAN 3.3 do gói sở hữu màn thêm vào (`led-toggle`, `cmd-state`, ...). Test truy vấn theo role và tên trước.

## E2E

- `e2e/fixtures/test.ts` cung cấp: `sim` (điều khiển ESP32 giả và stub của e2e-server: `setDevice`, `ack`, `sensor`, `freeze`, `reboot`, `reconnect`, `speak`, `ollama`, `bridge`, `info`, `reset` tự chạy trước mỗi test), `openGuest(path?)`, `signIn()` (qua form thật), `expectNoSeriousA11y(label)` (axe, chặn lỗi serious/critical), `shot(name)` (ảnh vào `e2e-screenshots/`, bị git bỏ qua), `cutServer(bool)` (chặn mọi yêu cầu và socket tới backend). Tài khoản giả `OWNER` của e2e nằm cùng file.
- Backend e2e là `backend/scripts/e2e-server.mjs` (cổng ngẫu nhiên, `WEB_APP_ROOT=app`): `global-setup.ts` khởi động nó, đặt `E2E_BASE_URL` và `E2E_CONTROL_URL`, dừng bằng `POST /stop`. Cách điều khiển nó nằm trọn trong `e2e/support/sim.ts`. Chủ giả: `OWNER` trong `e2e/fixtures/test.ts` (hiển thị là "Chủ nhà").
- Mỗi spec dùng `test` từ `e2e/fixtures/test.ts`, không mở trang bằng URL tuyệt đối. Kiểm tra bố cục dùng chung ở `e2e/smoke.spec.ts` (không cuộn ngang, đích chạm ≥ 44 px, axe).
- Chạy một lúc một bộ Playwright; tắt Vite/Chromium sau mỗi lượt.
<!-- FRONTEND:END -->
