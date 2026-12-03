# SECURITY.md: phiên web, Origin/CSRF và ma trận quyền (gói BM)

Phạm vi: SPEC mục 7 ở Mức 1. Push (đăng ký, kiểm endpoint, SSRF) thuộc gói PS. Mọi đường dẫn mã tính từ `backend/`.

## 1. Người dùng và quyền

| Persona | Là ai | Được gì |
|---|---|---|
| `anon` (khách) | Người xem không có tài khoản, kể cả qua tunnel | Trang, tệp PWA, `/api/public/devices`, `/api/auth/status`, live với `{type:'guest'}` (view công khai). Mọi API khác: 401 `UNAUTHENTICATED`. |
| `revoked` | Access token của một lần đăng nhập đã đăng xuất, đã bị thu hồi do dùng lại refresh token, của tài khoản bị khóa hoặc đổi mật khẩu, token rác | Như `anon`: 401. Live: `auth_failed` rồi đóng 4401. |
| `account` | Tài khoản do chủ tạo (role `admin`) | Toàn quyền như chủ (một loại tài khoản từ `acb9690`). |
| `owner` | Tài khoản đầu tiên | Như `account`; không thể bị khóa, xóa hay đổi mật khẩu bởi người khác. |

**Lệch PLAN:** PLAN liệt kê thêm `guest` và `member` (chỉ xem / có điều khiển). Từ `acb9690` hệ thống chỉ có một loại tài khoản: khi khởi động, `unifyAccounts()` đổi `member`/`guest` cũ thành `admin` và tăng `tokenVersion`, nên token cũ hết hiệu lực và không có role nào được nâng quyền khi chuyển giao diện. Muốn có tài khoản chỉ xem thì cần quyết định mới của chủ (thêm role và quyền trong `AuthService.can`). Ma trận sẵn chỗ cho persona mới.

**Ma trận:** `backend/test/security/matrix.ts` có một dòng cho mỗi route, kể cả alias `/api/dashboard/*` và `/api/mobile/*`, với mã trạng thái mong đợi cho từng persona. `matrix.test.ts` đỏ khi:
- route không có `@Require(...)` hay `@Public()`;
- route không có dòng trong ma trận, dòng ma trận không còn route, hoặc khai báo quyền khác với dòng;
- `POST /__test/clock` tồn tại khi không có `AIOT_E2E=1`;
- một lời gọi thật (5 persona: `anon`, token đã đăng xuất, token rác, `account`, `owner`) trả mã khác ma trận.

WebSocket nằm trong `ws-public.test.ts`.

Tóm tắt theo loại route:

| Loại | anon / revoked | account / owner |
|---|---|---|
| Trang, `/sw.js`, manifest, icon, `/trust`, `/app/*`, `/api/public/devices`, `/api/public/mode`, `/api/auth/status` | 200 (hoặc 30x) | như khách |
| `POST /api/auth/login`, `web/login` | 401 nếu sai; 429 khi bị khóa | như khách |
| `POST /api/auth/setup` | 409 khi đã có chủ; 403 nếu không gõ trực tiếp trên máy chạy backend | như khách |
| `@Require('authenticated' \| 'device:*' \| 'user:manage' \| 'audit:view')` | 401 `UNAUTHENTICATED` | qua cổng (200/201, hoặc 400/404 nghiệp vụ) |
| `/api/live` | khách: view công khai; token sai/thu hồi: 4401; Origin lạ: 403 | view đầy đủ và sự kiện chủ |
| `/aiot` (ESP32) | không có `DEVICE_TOKEN`: 401 | không đổi |

## 2. Phiên web (cookie)

- `POST /api/auth/web/login {username, password}` → `{ accessToken, expiresIn: 900, user }` và đặt cookie.
- `POST /api/auth/web/refresh` (chỉ cookie) → access token mới và cookie mới (xoay vòng).
- `POST /api/auth/web/logout {pushEndpoint?}` → `{ ok: true }`, xóa cookie.
- Cookie: `__Secure-aiot_rt=<refresh token>; HttpOnly; Secure; SameSite=Strict; Path=/api/auth/web; Max-Age=2592000` (30 ngày). Thân phản hồi không bao giờ chứa refresh token. `Cache-Control: no-store`.
- Access token 15 phút chỉ nằm trong bộ nhớ của app (`frontend/src/api/session.ts`). Khi tải lại trang, app gọi `web/refresh` để khôi phục phiên. `localStorage`, `sessionStorage` và `document.cookie` không chứa gì.
- API token cũ (`/api/auth/login|refresh|logout`, refresh token trong thân) giữ nguyên cho hai trang cũ và app sau này.

**Cookie `Secure` khi chạy e2e trên `http://127.0.0.1`:** không có cờ riêng cho e2e. Trình duyệt coi `http://localhost` và `127.0.0.1` là ngữ cảnh an toàn nên vẫn nhận cookie `Secure` và tiền tố `__Secure-` (Chromium của Playwright đã thử). Trên LAN, trang được chuyển sang HTTPS 3443; qua tunnel, trang đã là HTTPS. Một máy khác mở `http://<IP LAN>:3000` sẽ bị chuyển sang HTTPS trước khi đăng nhập.

**Họ phiên (migration `0010_session_family`):** mỗi lần đăng nhập tạo một `familyId`. Mỗi lần xoay vòng giữ nguyên họ, và access token mang `sid = familyId`. `authenticate()` từ chối token khi họ của nó không còn refresh token nào hiệu lực. Vì vậy:
- **Đăng xuất** thu hồi cả họ: access token của lần đăng nhập đó nhận 401 ngay, socket live của nó đóng 4401, hook gỡ Push chạy (`LogoutHooks`, PS đăng ký). Các lần đăng nhập khác của cùng tài khoản không bị ảnh hưởng. Đăng xuất hai lần không chạy lại hook.
- **Dùng lại refresh token cũ** (bị lộ): thu hồi cả họ, kể cả token mới nhất. Dòng refresh token có từ trước khi có họ phiên (`familyId` trống) vẫn theo cách cũ: thu hồi mọi phiên của tài khoản.
- **Refresh đồng thời xoay một lần:** yêu cầu thứ hai mang cùng cookie tới khi lần xoay đầu còn đang chạy thì nhận đúng kết quả đó. Với phiên web, cùng User-Agent trong 5 giây sau đó cũng vậy (hai tab, yêu cầu đã gửi đi trước khi nhận cookie mới). Ngoài cửa sổ này, hoặc khác User-Agent, thì coi là dùng lại.
- Đổi mật khẩu, khóa tài khoản: tăng `tokenVersion` và thu hồi mọi phiên, live của tài khoản đó đóng.

## 3. Origin, CSRF, WebSocket

- **Endpoint dùng cookie** (`/api/auth/web/*`): phải có `Origin` và Origin phải đúng nơi trang được phục vụ, tức scheme (TLS ở đây, hoặc `X-Forwarded-Proto: https` từ proxy cục bộ tin được) cộng `Host`. Khớp cho LAN `https://aiot.local:3443`, `http://localhost:3000` và host tunnel. Không có Origin, Origin `null`, site khác, khác cổng hoặc khác scheme, hay `Sec-Fetch-Site: cross-site` đều trả 403 `FORBIDDEN` và không đặt cookie. `SameSite=Strict` là lớp thứ hai.
- Các API khác dùng access token trong header `Authorization`, trình duyệt không tự gửi, nên không bị CSRF.
- **`/api/live`:** Origin lạ bị từ chối 403 ngay lúc upgrade. Kết nối không có Origin là client không phải trình duyệt (trình duyệt luôn gửi Origin cho WebSocket), nên không dùng được để tấn công chéo trang; vẫn cần token như trước.
- **`/aiot`** (ESP32): giữ xác thực `DEVICE_TOKEN`, không kiểm Origin.
- `WEB_ALLOWED_ORIGINS` (phân cách bằng dấu phẩy) thêm origin cho Vite dev (`http://localhost:5173`). Không đặt biến này trên máy demo.

## 4. Giữ nguyên và đã kiểm

- **Giới hạn đăng nhập:** 5 lỗi theo cặp tên/IP trong 15 phút thì khóa 5 phút; 20 lỗi theo IP thì khóa 15 phút; trả 429 `RATE_LIMITED`. Áp dụng cho cả `login` và `web/login`.
- Địa chỉ chuyển tiếp chỉ được tin khi đến từ loopback (`TRUST_PROXY`).
- Thiết lập chủ lần đầu chỉ chạy trên localhost.
- Giới hạn client live, tốc độ lệnh, kích thước payload, độ dài lời nói: không đổi.
- **View công khai:** live của khách được lọc theo danh sách khóa `PUBLIC_DEVICE_KEYS` (`id` mờ, `name`, `connected`, `ledEnabled`, `sensor{temperature, humidity, receivedAt, stale}`, `alerts`, `canControl`, `canChat`). Test kiểm cả `/api/public/devices`: khóa mới mà DK thêm vào view của chủ sẽ không lọt sang khách, và nếu lọt vào REST công khai thì test đỏ.
- **check:public cho phản hồi:** `ws-public.test.ts` quét mọi phản hồi cho khách đi qua tunnel giả (trang, `/sw.js`, manifest, `/api/network`, `/api/public/devices`, live khách) bằng `scripts/check-public.mjs`. Ngoài các mẫu chung, test tìm `DEVICE_TOKEN`, transcript vừa gõ, mật khẩu, token của chủ và MAC; kết quả phải là 0. `/api/network` qua tunnel không trả IP LAN.

## 5. Lỗi tìm thấy khi làm ma trận

- `PATCH /api/devices/:deviceId` với thân rỗng trả 500 (TypeORM không cho UPDATE không có cột). Đã sửa: không có gì để đổi thì trả thiết bị như cũ.

## 6. Còn lại cho gói sau

- **PS:** đăng ký `LogoutHooks.register(({ userId, familyId, pushEndpoint }) => …)` để gỡ đăng ký Push của trình duyệt khi đăng xuất. App gửi `pushEndpoint` trong thân `web/logout`.
- Mọi route mới cần `@Require`/`@Public` và một dòng trong `test/security/matrix.ts`.

## 7. Nhật ký (gói LG)

- **Quyền:** `GET /api/logs`, `/api/logs.csv`, `/api/logs/meta`, `/api/logs/files/:name` chỉ cho tài khoản chủ (role `owner`): `@Require('audit:view')` của AuthGuard trả 401 cho khách, token rác và token đã đăng xuất; `OwnerOnlyGuard` (`src/web/logs/owner.guard.ts`) trả 403 `FORBIDDEN` cho tài khoản khác (role `admin`, tài khoản chủ tạo cho thành viên) và ghi audit `denied`. Ma trận có 4 dòng: anon 401, account 403, owner 200 (tệp không có 404). `audit:view` của các route khác không đổi. Sự kiện live `log.line` chỉ gửi tới socket của role `owner` (`canReceive` trong `web/live/live-events.ts`, dùng ở `LiveHub` và `GET /api/live/events`); khách và tài khoản khác không nhận; sự kiện không kèm nội dung, chỉ báo tab nào có dòng mới; nội dung đọc lại qua REST có kiểm quyền. Nội dung hội thoại giọng nói (`[AI Decision] Transcript ... Reply ...`) chỉ chủ thấy qua API và được đánh dấu `private: true`.
- **Redact** (`src/web/logs/redact.ts`, chạy trên mọi chuỗi trước khi trả, cả CSV và tệp log; tab Hệ thống redact ngay khi ghi vào bộ đệm): giá trị `Authorization` / `Bearer`, header `Cookie`/`Set-Cookie`, cookie `__Secure-*`/`aiot_*`, JWT, khóa Google/Gemini `AIza...`, VAPID (`VAPID_*=`), endpoint Web Push (FCM, Mozilla, WNS, Apple), `p256dh`/`auth` của subscription, mọi `password|passwd|pwd|secret|token|api_key|private_key|credential` dạng `tên=giá trị`, `tên: giá trị`, `"tên":"giá trị"`, mật khẩu trong URL (`user:pass@`), chuỗi mờ ≥ 40 ký tự có cả chữ và số, và giá trị thật của mọi biến môi trường có tên chứa `TOKEN|SECRET|PASSWORD|API_KEY|PRIVATE_KEY|VAPID` (`DEVICE_TOKEN`, `GEMINI_API_KEY`, `AUTH_JWT_SECRET`, `OWNER_PASSWORD`...). Tìm kiếm chạy trên chữ đã redact, nên không dò được bí mật bằng `q`.
- **Đọc tệp:** chỉ tệp thường nằm ngay trong thư mục log đã cấu hình (`AIOT_LOG_DIR`, mặc định `backend/logs`; demo: `.demo/logs`). Tên phải khớp `^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.(log|txt)$` và không chứa `..`; đường dẫn tuyệt đối, `/`, `\`, ký tự mã hóa, symlink, thư mục con, và mọi tệp mà realpath ra ngoài thư mục đều 404 (giống tệp không tồn tại). Chỉ đọc 2 MB cuối.
- **Giới hạn:** trang tối đa 100 mục (`limit` ngoài 1–100 là 400), CSV tối đa 5000 dòng, `q` tối đa 200 ký tự, mỗi dòng hệ thống tối đa 2000 ký tự, bộ đệm 2000 dòng, sự kiện live mỗi tab tối đa một lần mỗi 1,5 s (bộ đệm 500 sự kiện không bị log làm đầy nhanh).
- Test: `backend/test/web/logs.test.ts` (redact từng loại bí mật, path traversal, giới hạn trang, quyền REST + live chủ/khách), `test/security/matrix.ts` (4 dòng).
- **Giao diện (LG2):** bảng/thẻ và Sheet chi tiết chỉ hiện các trường API đã trả (đã redact); không thêm dữ liệu mới, không đưa mã hành động hay chi tiết vào thuộc tính `data-*`. `web_led_acks` (lần đổi đèn gần nhất) chỉ giữ mã thiết bị, thời điểm, bật/tắt; `ledAckAt` vẫn chỉ có trong snapshot của chủ/quản trị (e2e DK kiểm khách không thấy).
