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

- `/api/live` giữ giao thức cũ. `ready` của chủ thêm `cursor`. Chủ nhận `{ type: 'event', event: { type, eventId, deviceId, at, refId? } }`; khách không bao giờ nhận. Phát bằng `liveEvents.publish({ type, deviceId, refId })` với loại `conversation.created`, `schedule.changed`, `schedule.ran`, `alert.opened`, `alert.closed`, `rule.ran`, `settings.changed`, `log.line` (LG); `deviceId: null` gửi mọi chủ.
- `GET /api/live/events?after=<eventId>` (cần đăng nhập) → `{ reset: false, events, cursor }`. Không có `after`, cursor của lần chạy server khác, hoặc cũ hơn bộ đệm 500 sự kiện → `{ reset: true, events: [], cursor }`: tải lại snapshot rồi đi tiếp từ `cursor` (khớp `src/api/live.ts` của NF).
- Trạng thái thiết bị cho UI lấy từ snapshot: `connected`, `sensor.receivedAt` (= `lastSampleAt`). DK thêm chẩn đoán.

## Nhật ký (gói LG): `src/web/logs/`

Chỉ tài khoản chủ (role `owner`): khách và token sai/thu hồi 401 (`@Require('audit:view')`), tài khoản khác (role `admin`) 403 `FORBIDDEN` (`OwnerOnlyGuard`). Mọi chuỗi trả về đã qua `redact()` (SECURITY.md mục 7).

- `GET /api/logs?tab=actions|device|system&level=info,warn,error&source=a,b&deviceId=&from=&to=&q=&cursor=&limit=` → `{ items, nextCursor, followCursor, more }`. Mặc định `tab=actions`, `limit` 50 (1–100, ngoài khoảng 400). Mới nhất trước, cùng thời điểm thì theo `id` giảm dần. `nextCursor` (null là hết) cho trang cũ hơn. `from`/`to` là ISO; `q` tối đa 200 ký tự, không phân biệt hoa thường (cả tiếng Việt), tìm trên chữ đã redact (bí mật bị ẩn không tìm ra được).
- **Theo dõi trực tiếp:** `GET /api/logs?...&newer=<followCursor>` trả các mục mới hơn mục đó (mới nhất trước), `followCursor` mới để gọi tiếp, `more: true` khi còn nhiều hơn một trang (gọi lại ngay). Không dùng chung `cursor` và `newer`.
- `item`: `{ id, tab, at, level: 'info'|'warn'|'error', source, message, deviceId, actor, action, result, detail, private? }`. `id` có tiền tố nguồn (`audit:`, `sched:`, `rule:`, `alert-open:`, `alert-close:`, `dev:`, `boot:`, `sys:`, `file:`). `message` là một câu tiếng Việt dựng sẵn ("Bật đèn", "ESP32 mất kết nối", "ESP32 khởi động lại: Sụt nguồn (brownout)"). `private: true` = nội dung hội thoại giọng nói (transcript/reply).
- **Nguồn theo tab** (`source=`): `actions`: `web`, `app`, `voice`, `mqtt`, `system` (cột `source` của `aiot_audit_logs`), `schedule` (`web_schedule_runs`), `rule` (`web_rule_runs`), `alert` (mở và đóng của `web_alert_events`). `device`: `connection` (kết nối/mất kết nối kèm lý do: mất nhịp tim, mã đóng WebSocket, thời gian đã kết nối), `ack` (lệnh không có ACK, lấy từ audit lỗi), `boot` (`web_device_boots`, lý do reset; panic/watchdog/brownout là `error`, bật nguồn `info`, còn lại `warn`). `system`: `backend`, `esp32`, `bridge`, `ollama`, `tts`, `voice`, `mqtt`, `auth`, `db`.
- **Mức:** audit `ok`→info, `denied`→warn, `error`→error; lịch `missed`/`unconfirmed`→warn, `failed`→error; luật `unconfirmed`→warn, `failed`→error; cảnh báo mở→warn, đóng→info.
- `GET /api/logs.csv?<cùng bộ lọc, không cursor>` → CSV UTF-8 có BOM, CRLF, tối đa 5000 dòng (`limit` ≤ 5000), cột `thoi_diem,muc,nguon,thiet_bi,nguoi,hanh_dong,ket_qua,noi_dung,chi_tiet`; ô bắt đầu bằng `= + - @` được thêm `'`. Tên tệp `nhat-ky-<tab>-<ngày>.csv`.
  - **Cột (LG3):** `hanh_dong` giữ mã gốc để máy đọc (`led:on`, `alert:humidity_high`, `led_on`...).
  - `noi_dung` và `chi_tiet` là chữ tiếng Việt giống hệt màn hình: nhãn hành động ("Bật đèn", "Cảnh báo độ ẩm cao"), lỗi tiếng Anh của gateway/nhạc/WebSocket đã dịch ("LED acknowledgement timed out" → "ESP32 không xác nhận lệnh đèn (quá thời gian)"), intent sau "→" ("Bật đèn giúp mình -> led_on" → "Bật đèn giúp mình → Bật đèn"; intent lạ "→ <intent> (Khác)").
  - Mã không có trong bảng: `noi_dung` = `Khác: <mã>` (màn hình hiện mã kèm nhãn "Khác").
  - DB lưu nguyên chuỗi gốc (mã lỗi, `detail` của audit không đổi); Việt hoá lúc đọc, cho cả `GET /api/logs` (trường `message`, `detail`) lẫn CSV. Tìm `q=` khớp cả chữ Việt của chi tiết gốc ("quá thời gian").
  - **Bảng nhãn:** bản dùng chung ở `backend/src/web/logs/labels.ts` (`ACTION_LABELS`, `INTENT_LABELS`, `DETAIL_TEXTS`, `actionLabel`, `intentText`, `detailText`; không import gì). `frontend/src/features/logs/labels.ts` giữ bản riêng cùng nội dung; unit `labels.test.ts` nhập thẳng tệp backend và so ba bảng cùng kết quả hàm, nên thêm mã/intent/chuỗi lỗi mới phải sửa cả hai tệp.
- `GET /api/logs/meta` → `{ tabs: { actions: [...], device: [...], system: [...] }, levels, maxLimit: 100, csvMaxRows: 5000, files: [{ name, size, modifiedAt }] }`.
- `GET /api/logs/files/:name?level=&q=&cursor=&limit=` → `{ name, items, nextCursor, truncated }`: tệp trong thư mục log (dòng cuối trước; chỉ đọc 2 MB cuối, tối đa 20 000 dòng). Tên chỉ là tên tệp `.log`/`.txt` nằm ngay trong thư mục; sai hoặc không có → 404.
- **Thư mục log:** `AIOT_LOG_DIR` (mặc định `backend/logs`, nơi `scripts/aiot-supervisor.ps1` ghi `backend-<giờ>.log`, `.err.log`, `supervisor.log`, `tunnel.log`). Chế độ demo luôn đọc `backend/.demo/logs` (demo-server ghi tệp mẫu), không bao giờ đọc `backend/logs` thật.
- **Tab Hệ thống** là bộ đệm vòng 2000 dòng trong tiến trình: `console.log/info/debug` (info), `warn`, `error` được bọc (vẫn in ra terminal và `backend.log` như cũ), redact khi ghi. Voice bridge in qua `Local voice: ...`. Mỗi 60 s đọc `/api/tags`, `/health` (không suy luận) và ghi một dòng khi Ollama, bridge hoặc TTS đổi trạng thái (`AIOT_LOG_STATUS=false` để tắt).
- **Live:** dòng mới → `{ type: 'event', event: { type: 'log.line', deviceId: null, refId: 'actions'|'device'|'system' } }`, chỉ tới socket của role `owner` (cả khi đọc bù qua `GET /api/live/events`), mỗi tab tối đa một lần mỗi 1,5 s, không kèm nội dung. Màn đang "Theo dõi trực tiếp" gọi `GET /api/logs?...&newer=<followCursor>` khi nhận sự kiện của tab đang mở; sau `live.onReset` thì tải lại trang đầu.
- **Bảng mới:** `web_device_events` (migration `0100_device_events`): kết nối/mất kết nối/ACK timeout; xóa dòng cũ hơn 90 ngày khi khởi động. `AuthService.onAudit(listener)` gọi sau mỗi lần ghi audit.
- **Thứ tự xác định (LG2):** sự kiện thiết bị cùng một mili giây (kết nối, mất kết nối, ACK timeout) được ghi cách nhau 1 ms theo thứ tự xảy ra (`LogsService.record`), nên `(thời điểm giảm dần, id giảm dần)` luôn ra đúng thứ tự đó thay vì theo `id` ngẫu nhiên.
- **Mã hành động:** `message` của dòng audit là nhãn của backend; mã backend chưa có nhãn (vd `alert:humidity_high` của bộ theo dõi cảm biến) thì `message` = mã thô và frontend tự Việt hoá bằng `src/features/logs/labels.ts` (bảng chung duy nhất ở frontend).

## Lần đổi đèn gần nhất (`ledAckAt`, gói LG2)

- `AiotGateway.onLedAck(listener(deviceId, enabled, at))`: gọi khi ESP32 ACK một lệnh đèn bật/tắt từ mọi đường (nút, lịch, luật qua `setDashboardLed`; giọng nói và lệnh gõ qua lượt hội thoại; cả ACK đến muộn). Lệnh màu/hiệu ứng/độ sáng không tính.
- `DeviceControlService` nghe hook này: ghi vào bộ nhớ (`ack-times.ts`, `ledAckView`) và upsert bảng `web_led_acks` (`deviceId` khóa chính, `ackAt`, `enabled`; migration `0110_led_acks`, một hàng mỗi thiết bị); đọc lại khi khởi động (`onApplicationBootstrap`). Snapshot của chủ/quản trị mang `ledAckAt` (ISO hoặc `null`); khách không thấy.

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
  { id: 'schedules', label: 'Lịch', path: '/lich', icon: CalendarClock, tab: 'schedule', order: 20 }, // import { CalendarClock } from 'lucide-react'
];
// src/features/<feature>/routes.tsx
export const routes: FeatureRoute[] = [
  { path: '/lich', element: <SchedulesPage />, requiresLogin: true },
];
```

- Kiểu `NavItem`, `FeatureRoute` nằm ở `src/app/featureTypes.ts`. Đường dẫn là tuyệt đối dưới `/app` (router có `basename`).
- `icon`: một icon của `lucide-react` (component, không phải ký tự Unicode/emoji); app vẽ 18 × 18, `strokeWidth` 1,75, trong khung rộng cố định.
- `tab`: `room` · `schedule` · `history` · `more`. **Một nguồn tên** (`src/app/nav.ts`): tab điện thoại lấy nhãn và icon của mục có `order` nhỏ nhất trong tab, nên điện thoại và thanh bên PC luôn cùng chữ (hiện là Phòng, Lịch, **Hội thoại**, Thêm; không còn "Lịch sử"). Tab chỉ hiện khi có mục thuộc nó (Phòng và Thêm luôn hiện). Mục `tab: 'more'` nằm trong trang `/them`. PC liệt kê mọi mục ở thanh bên, xếp theo `order`. Điện thoại: tab có nhiều màn (Hội thoại, Môi trường) có thanh `.subnav` phía trên trang.
- `ownerOnly: true`: chỉ tài khoản `role: 'owner'` thấy mục (thanh bên, tab, trang Thêm), ví dụ "Nhật ký" của gói LG. Route vẫn cần tự kiểm quyền (backend trả 403).
- `requiresLogin: true`: khách thấy trạng thái "Cần đăng nhập" (icon `Lock`) kèm **một** nút Đăng nhập; topbar ẩn nút Đăng nhập của nó ở trang này và ở `/dang-nhap`.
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
- Hiển thị trạng thái bằng `<StatusBadge kind={state} />` (icon lucide kèm chữ: Đã xác nhận · Đang gửi · Chưa xác nhận · Lỗi · Ngoại tuyến · Trực tuyến · Chưa gửi). Giao diện không dùng chữ "Online/Offline".

**Live** (`src/api/live.ts`): WebSocket `/api/live` (wss khi trang là https); bản tin đầu `{type:'auth', token}` hoặc `{type:'guest'}`. Nối lại sau 1 s, 2 s, 4 s … tối đa 15 s (± 20%). Trong lúc socket đứt đọc HTTP mỗi 5 s (`/api/devices` hoặc `/api/public/devices`). Dữ liệu live đến sau thắng snapshot HTTP đến trễ. Chủ: sau `ready` client lấy cursor bằng `GET /api/live/events` (không `after`), sau mỗi lần nối lại gọi `GET /api/live/events?after=<eventId>`: trả `{ reset:false, events }` thì phát từng sự kiện qua `live.onEvent`; trả `{ reset:true, cursor }` thì tải lại snapshot và gọi `live.onReset` (màn tự tải lại danh sách của mình). Sự kiện trùng `eventId` bị bỏ.

**Phiên** (`src/api/session.ts`): token chỉ ở bộ nhớ; tải lại trang là đăng nhập lại (tạm, BM đổi sang cookie). Một lần refresh dùng chung cho mọi yêu cầu đồng thời; refresh bị từ chối (401) thì phiên kết thúc, lỗi mạng thì giữ phiên. BM chỉ đổi phần bên trong, giữ nguyên `SessionApi`. Đăng xuất hoặc đổi tài khoản: live xóa snapshot riêng tư, đóng socket, nối lại làm khách.

## Giao diện: Tailwind CSS v4, shadcn/ui, lucide (gói UI-A)

Mọi thứ đóng gói cục bộ (`@tailwindcss/vite` khi build): không CDN, không web font (font hệ thống trong `--font`). `check:public` và test "0 yêu cầu ra ngoài" (`e2e/pwa.spec.ts`) phải xanh.

- **CSS:** `src/main.tsx` chỉ nạp `src/styles/app.css` (`@import "tailwindcss"`, `tokens.css`, `legacy.css`, `@theme inline`). Thứ tự lớp: theme < base < components (`legacy.css`) < utilities; CSS riêng của feature (`import './x.css'` trong feature) không nằm trong lớp nào nên vẫn thắng.
- **Token** (`src/styles/tokens.css`, sáng/tối theo hệ thống; `dark:` cũng theo hệ thống): nền trung tính sáng, một màu nhấn xanh mòng két dịu. Dùng lớp Tailwind theo tên shadcn: `bg-background` `text-foreground` `bg-card` `bg-primary text-primary-foreground` `bg-muted` `text-muted-foreground` `bg-accent text-accent-foreground` `border-border` `border-input` `ring-ring` `bg-sidebar`, trạng thái `text-success`/`bg-success-soft`, `text-warning`/`bg-warning-soft`, `text-destructive`/`bg-destructive-soft`, `text-neutral-tone`/`bg-neutral-soft`. Tên cũ (`--bg`, `--surface`, `--surface-2`, `--text`, `--muted` = màu CHỮ phụ, `--accent` = màu nhấn, `--ok`, `--warn`, `--err`, `--off`, `--radius`, `--tap`) vẫn có cho CSS feature cũ. Không viết màu cứng.
- **Điểm gãy:** `md:` = 900 px (bố cục máy tính: thanh bên, không tab bar), giữ như trước UI-A. Các điểm khác (`sm`, `lg`, ...) là mặc định Tailwind.
- **Component shadcn** (chép vào repo theo cách của shadcn, import tương đối, không alias `@/`): `src/components/ui/` có `button` (+ `button-variants.ts`), `card` (Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter), `input`, `label`, `badge` (thêm tông `success`/`warning`/`destructive`/`neutral`), `separator`; `src/lib/utils.ts` có `cn()`. Thêm component mới: chép mã shadcn (new-york) vào cùng thư mục, sửa import về `../../lib/utils`; chỉ thêm gói Radix khi component thật sự cần (hiện chỉ `@radix-ui/react-slot`).
- **Cỡ nút:** máy tính `default` 36 px, `sm` 32 px, `lg` 40 px. Điện thoại và màn cảm ứng (`max-width: 899px` hoặc `pointer: coarse`): mọi `[data-slot="button"]`, `[data-slot="input"]`, `.input` tối thiểu 44 px (quy tắc trong `app.css`). Phần tử tự dựng bằng `buttonVariants` phải có `data-slot="button"`. `bigEnoughTargets` của e2e dùng cùng truy vấn media: 44 px trên điện thoại, 32 px trên máy tính.
- **Icon:** chỉ `lucide-react` (không ký tự Unicode/emoji làm icon). Menu: 18 × 18, `strokeWidth` 1,75, bọc trong `NavIcon` (`src/app/Layout.tsx`, khung rộng cố định). Trong nút: icon `aria-hidden`, tên nút là chữ.
- **Khung (`src/app/Layout.tsx`):** `.shell` là flex dọc `min-h-dvh`; topbar dính trên (thương hiệu trái; chip `Máy chủ`/`ESP32` có chấm màu và nút tài khoản bên phải; nút Đăng nhập gọn `sm` outline, ẩn ở `/dang-nhap` và trang khoá); `.banner-stack` nằm đầu cột nội dung (0, 1 hay 2 banner chỉ cao đúng chữ); `<main id="main">` có khung `max-w-6xl` căn giữa; tab bar cố định dưới (điện thoại).
- **`src/ui`** (API giữ nguyên, nay dựng trên shadcn/Tailwind): `Button`/`LinkButton` (`variant`: `primary` → default, `secondary` → outline, `danger` → destructive, `ghost`; `size`: `default`/`sm`/`lg`/`icon`; vẫn có lớp `btn btn-<variant>` làm móc cho CSS feature, không mang style), `StatusBadge` (icon lucide + chữ; `dot` cho chip kết nối), `ScreenState` (bốn trạng thái, icon lucide `LoaderCircle`/`Inbox`/`CloudOff`/`Lock`), `Banner` (thông báo gọn trong `.banner-stack`), `ConnBanner` ("Đang kết nối lại…" chỉ hiện khi tình trạng đó kéo dài `RECONNECT_BANNER_DELAY_MS` = 1000 ms, "Mất kết nối" hiện ngay), `ConnectionPills`, `ToastProvider`/`useToast`, định dạng giờ/số tiếng Việt (`formatTime`, `formatNumber`, ...). Mọi màn xử lý đủ bốn trạng thái; mỗi trạng thái kèm biểu tượng và chữ.
- **Lớp cũ** (`src/styles/legacy.css`: `.card`, `.stack`, `.row`, `.grid-2`, `.field`, `.input`, `.badge`, `.metrics`, `.list`, `.subnav`, `.toast`): đã đổi sang token mới để các màn chưa chuyển vẫn đúng. Gói UI-B chuyển từng màn sang Tailwind/shadcn rồi xóa lớp không còn dùng.
- **Tabs** (gói LG, `src/components/ui/tabs.tsx`): API của shadcn (`Tabs value onValueChange`, `TabsList`, `TabsTrigger value`, `TabsContent value`) nhưng không cần gói Radix: mẫu ARIA tabs, phím ←/→/Home/End, trên điện thoại mỗi tab cao ≥ 44 px. Nếu sau này thêm bản Radix thì giữ một bản và giữ API này.
- **Sheet** (gói LG2, `src/components/ui/sheet.tsx`): `Sheet open onOpenChange side="right|left|bottom|top" title description? footer?`, không cần Radix: dựng trên `<dialog>` gốc mở bằng `showModal()` (giữ tiêu điểm trong sheet, trang sau bị vô hiệu, Esc đóng), bấm nền hoặc nút "Đóng" (×) cũng đóng, trả tiêu điểm về chỗ cũ, khóa cuộn trang khi mở. Nội dung chỉ dựng khi mở. Nếu sau này có `@radix-ui/react-dialog` thì giữ một bản và giữ API này.
- **Màn Nhật ký** (gói LG, `src/features/logs/`, `/nhat-ky`): mục `ownerOnly` (tab "Thêm" trên điện thoại, thanh bên trên máy tính); tài khoản không phải chủ thấy trạng thái thiếu quyền, khách thấy "Cần đăng nhập". Ba tab theo `?tab=thao-tac|thiet-bi|he-thong`. Theo dõi trực tiếp nghe `live.onEvent` loại `log.line` của tab đang mở rồi gọi `newer=<followCursor>`; tắt khi rời màn.
  - **Từ 1024 px** (`lg`, `useMediaQuery(WIDE_QUERY)`): bảng shadcn `Thời gian | Mức | Nguồn | Nội dung | Thiết bị | Kết quả` (cột Thiết bị chỉ từ 1280 px), mỗi dòng ~37 px, nội dung một dòng (chi tiết mờ phía sau, cắt `…`); thanh lọc một hàng dính dưới topbar (ô tìm, Mức dạng 3 nút icon, Nguồn, khoảng ngày, "Trực tiếp" (tên đầy đủ "Theo dõi trực tiếp", hiện đủ từ 1440 px), CSV, Xóa lọc); header bảng dính ngay dưới thanh lọc (chiều cao đo bằng ResizeObserver). Tab Hệ thống có thêm ô "Đọc từ" nên thanh lọc có thể xuống hai hàng ở 1280 px.
  - **Dưới 1024 px:** thẻ gọn (giờ, mức, nguồn; nội dung ≤ 2 dòng; người/thiết bị/kết quả/chi tiết một dòng mờ); hàng trên cùng là ô tìm và nút "Bộ lọc (n)" mở Sheet dưới (Mức, Đọc từ, Nguồn, Từ/Đến ngày, Theo dõi trực tiếp, Xuất CSV; chân: Xóa lọc, Xong).
  - Bấm dòng/thẻ mở Sheet "Chi tiết dòng nhật ký" (phải trên máy tính, dưới trên điện thoại): thời điểm đầy đủ, nội dung, hành động (nhãn Việt; mã lạ kèm "Khác"), người, thiết bị, kết quả, chi tiết.
  - **Mã hành động:** `labels.ts` (`actionText`, `messageText`) là bảng chung duy nhất; mã lạ hiện nguyên văn kèm nhãn "Khác" (`log-other`).
  - Mã test: `log-tab-<slug>`, `log-row` (`tr` hoặc `li`, kèm `data-id`, `data-level`, `data-source`, `data-fresh`), `log-open`, `log-level`, `log-source`, `log-message`, `log-other`, `log-search`, `log-apply`, `log-filter-bar`, `log-filters` (nút Bộ lọc, chỉ điện thoại), `log-filters-done`, `log-level-info|warn|error`, `log-source-filter`, `log-file`, `log-follow`, `log-following`, `log-csv`, `log-more`, `log-list`, `log-detail`. Trên điện thoại các nút lọc chỉ có trong DOM khi Sheet mở.
- **Chữ:** toàn tiếng Việt: Trực tuyến/Ngoại tuyến (không "Online/Offline"); e2e `layout.spec.ts` chặn lại.

**Mã test cố định:** `conn-server` và `conn-device` (kèm `data-state`), `logout`, `topbar-login`, `login-card`, `demo-banner`. Các mã còn lại ở PLAN 3.3 do gói sở hữu màn thêm vào (`led-toggle`, `cmd-state`, ...). Test truy vấn theo role và tên trước.

## E2E

- `e2e/fixtures/test.ts` cung cấp: `sim` (điều khiển ESP32 giả và stub của e2e-server: `setDevice`, `ack`, `sensor`, `freeze`, `reboot`, `reconnect`, `speak`, `ollama`, `bridge`, `info`, `reset` tự chạy trước mỗi test), `openGuest(path?)`, `signIn()` (qua form thật), `expectNoSeriousA11y(label)` (axe, chặn lỗi serious/critical), `shot(name)` (ảnh vào `e2e-screenshots/`, bị git bỏ qua), `cutServer(bool)` (chặn mọi yêu cầu và socket tới backend). Tài khoản giả `OWNER` của e2e nằm cùng file.
- Backend e2e là `backend/scripts/e2e-server.mjs` (cổng ngẫu nhiên, `WEB_APP_ROOT=app`): `global-setup.ts` khởi động nó, đặt `E2E_BASE_URL` và `E2E_CONTROL_URL`, dừng bằng `POST /stop`. Cách điều khiển nó nằm trọn trong `e2e/support/sim.ts`. Chủ giả: `OWNER` trong `e2e/fixtures/test.ts` (hiển thị là "Chủ nhà").
- Mỗi spec dùng `test` từ `e2e/fixtures/test.ts`, không mở trang bằng URL tuyệt đối. Kiểm tra bố cục dùng chung ở `e2e/smoke.spec.ts` (không cuộn ngang, đích chạm ≥ 44 px trên điện thoại / ≥ 32 px trên máy tính, axe) và `e2e/layout.spec.ts` (UI-A, chỉ project 390, tự đặt cửa sổ 1280 × 800 cho phần máy tính: 2 banner không đẩy `<main>`, không cuộn dọc thừa ở trang khoá, nút Đăng nhập topbar, card đăng nhập căn giữa, icon thanh bên thẳng hàng, không còn ký tự icon cũ, nhãn tab = nhãn thanh bên, không chữ Online/Offline).
- Chạy một lúc một bộ Playwright; tắt Vite/Chromium sau mỗi lượt.
<!-- FRONTEND:END -->
