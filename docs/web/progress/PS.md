# Tiến độ gói PS (Web Push)

Nhánh `web/ps`, tách từ `feature/web-app` 00a9802 (đã có AI). Chưa push.

## Đã xong
- **Khóa VAPID** (`backend/src/web/push/push.service.ts`): tạo một lần bằng `web-push`, lưu `push-vapid.json` cạnh `aiot.sqlite` (thư mục dữ liệu, quyền 600, cờ `wx` để hai lần khởi động không ghi đè nhau). SQLite trong bộ nhớ/PostgreSQL: chỉ giữ trong tiến trình. e2e dùng thư mục dữ liệu cô lập của `e2e-server`. `GET /api/push/public-key` chỉ trả `{ publicKey }`.
- **Đăng ký** (`web_push_subscriptions`, migration `0070_push_subscriptions`): chủ sở hữu, lần đăng nhập (`familyId` lấy từ `sid` của access token), origin, endpoint (duy nhất qua SHA-256), khóa p256dh/auth, ngày tạo, lần gửi được gần nhất, trạng thái, số lần lỗi. Tối đa 10 đăng ký mỗi tài khoản (bỏ cái cũ nhất).
  - `POST /api/push/subscriptions` (`authenticated`, `@Idempotent({ required: true })`, zod strict) → `{ id, status, createdAt, lastSuccessAt }`; cùng endpoint thì cập nhật, chuyển sang lần đăng nhập mới.
  - `GET /api/push/subscriptions/:id`, `DELETE /api/push/subscriptions/:id` (`authenticated`, DELETE có `Idempotency-Key`): chỉ đăng ký của chính tài khoản; của người khác trả 404 như id không có. Không route nào trả endpoint hay khóa.
- **Kiểm endpoint chống SSRF** (`endpoint.ts`): chỉ `https:` cổng 443, không user/password, host thuộc FCM (`fcm.googleapis.com`, `android.googleapis.com`), Mozilla (`*.push.services.mozilla.com`), Windows (`*.notify.windows.com`), Apple (`web.push.apple.com`, `*.push.apple.com`); IP literal bị từ chối; phân giải DNS (mọi địa chỉ) và từ chối nếu có một địa chỉ nội bộ/loopback/link-local/CGNAT/multicast/ULA/IPv4-mapped. Kiểm lúc đăng ký và lại lúc gửi. Thông báo lỗi không lặp lại endpoint. `AIOT_E2E=1` mới nhận dịch vụ giả trên `127.0.0.1`/`localhost`.
- **Gửi** (`sender.ts`): `web-push.generateRequestDetails` (aes128gcm, VAPID, TTL 3600, urgency high) rồi gửi bằng `node:https` tới **đúng địa chỉ đã kiểm** (lookup ghim, không hỏi DNS lần hai), **không theo chuyển hướng** (3xx = lỗi), timeout 10 giây. 404/410 thì xóa đăng ký; lỗi khác đánh dấu `failing`, thử lại lần sau. Log chỉ có id đăng ký, số lượng, mã HTTP.
- **`NotificationService.notify()`** (CB): vẫn ghi hộp cảnh báo trong app và phát live trước; cảnh báo mới (`opened`) gửi Push chạy nền; có ít nhất một máy nhận thì `delivery = 'in_app,push'`. Payload: `{ title: 'Có cảnh báo phòng', body: 'Mở ứng dụng để xem chi tiết.', url: '/app/canh-bao', tag }`, không số đo hay tên thiết bị.
- **Đăng xuất** (`LogoutHooks` của BM): xóa đăng ký do lần đăng nhập đó tạo (theo `familyId`) và theo `pushEndpoint` nếu app gửi lên.
- **Service worker** (`appServiceWorker` trong `backend/src/network/pwa.ts`, nơi HP sinh `/sw.js`): `push` hiện thông báo (tiêu đề mặc định "Có cảnh báo phòng", payload hỏng vẫn hiện chữ chung), `notificationclick` mở/đưa lên màn Cảnh báo (chỉ đường dẫn `/app/...`).
- **Màn Thông báo** `/thong-bao` (tab Thêm, cần đăng nhập): "Bật thông báo" (xin quyền → khóa công khai → `PushManager.subscribe` → POST), "Tắt thông báo", trạng thái lấy từ máy chủ theo id đã lưu (đăng ký đã bị gỡ thì hiện "Chưa bật"), hướng dẫn iPhone/iPad (Safari → Thêm vào MH chính → mở từ biểu tượng → bật), giải thích khi bị chặn quyền, không hỗ trợ hoặc không phải HTTPS; luôn có liên kết tới hộp cảnh báo trong app. Đăng xuất khi màn đang mở thì hủy đăng ký trong trình duyệt.
- `docs/web/OPERATIONS.md`: mục "Web Push".

## Kiểm thử
- Backend `test/web/push.test.ts` 7/7: bộ kiểm endpoint (http, cổng lạ, host lạ và host giả dạng, IP literal, DNS trả IP nội bộ kể cả lẫn với IP công khai, user/password, quá dài, dịch vụ giả chỉ khi `AIOT_E2E=1`), không theo chuyển hướng và ghim địa chỉ, VAPID một lần trong thư mục dữ liệu, mã hóa RFC 8291 giải được bằng khóa trình duyệt giả + header VAPID, 500 giữ lại / 410 dọn, quyền sở hữu, hook đăng xuất, HTTP (khách 401, phản hồi không chứa endpoint/khóa, tài khoản khác nhận 404).
- Ma trận quyền: 4 dòng mới (khách 401 mọi route Push); `test/security/*` và `test/web/migrations.test.ts` xanh; `test/web/alerts.test.ts` của CB xanh.
- Frontend Vitest `src/features/push` 6/6.
- E2E `frontend/e2e/push.spec.ts` (390, dịch vụ push giả): đang chạy (chờ khóa).

## Lệch PLAN / ghi chú
- **Service worker:** `/sw.js` của HP được sinh trong `backend/src/network/pwa.ts`, không nằm trong `frontend/src/pwa/**`; phần `push`/`notificationclick` thêm vào đó (+22 dòng, không đổi phần cache).
- **Logout gửi `pushEndpoint`:** cần sửa `frontend/src/api/session.ts` (của NF/BM, ngoài danh sách). Thay vào đó máy chủ gỡ theo lần đăng nhập (`familyId` trong access token), nên không cần thân logout; hook vẫn nhận `pushEndpoint` nếu sau này app gửi.
- **Thêm ngoài danh sách:** `backend/test/web/push.test.ts`, `frontend/src/features/push/push.test.tsx` (tệp test mới, như các gói trước); thêm `GET /api/push/subscriptions/:id` để màn Thông báo biết đăng ký còn trên máy chủ không (chỉ của chính mình, không có endpoint).
- **e2e:** Chromium headless không tới được dịch vụ push thật, nên `PushManager` của trang trả đăng ký của dịch vụ giả (khóa do test tạo); sự kiện push tới service worker thật bắn qua DevTools (`ServiceWorker.deliverPushMessage`). Điện thoại thật nhận Push khi app ở nền vẫn phải kiểm tay (SPEC 8).
- `VAPID_SUBJECT` (tùy chọn, `.env`) mặc định `mailto:` một địa chỉ giả `example.com`.
