# Rà bảo mật cuối (gói QA)

Rà bằng đọc code trên `feature/web-app` c485247 (NB…LU, AI), rà lại phần Push sau khi PS merge (162150e), đối chiếu SPEC 7 và PLAN 8.2. Mỗi dòng PASS dẫn tới test tự động đang xanh trong `npm run check` hoặc tới đoạn code đã đọc. Mức lỗi: **Chặn** (không được demo), **Cao** (sửa trước demo qua tunnel), **Trung bình**, **Thấp**.

## Kết quả

| # | Hạng mục | Kết quả | Bằng chứng |
|---|---|---|---|
| 1 | Kiểm kê route: mọi route có khai báo quyền (`@Require` / `@Public`) và đúng một dòng ma trận | PASS | `backend/test/security/matrix.test.ts` ("route inventory"); 73 dòng trong `matrix.ts` |
| 2 | Ma trận quyền REST: khách, token thu hồi, token rác bị 401 với mọi thao tác đèn, nhạc, chat, lịch, hẹn giờ, luật, cài đặt, phòng, người dùng, nhật ký; đọc hội thoại, CSV, lịch sử, metrics cần đăng nhập | PASS | `matrix.test.ts` ("permission matrix over REST"); Schedules/Timers (HG), Alerts (CB), Rules (LU), System/Assistant settings (AI) đều có dòng |
| 3 | Route Push (khóa công khai, đăng ký, xem, hủy) trong ma trận, khách bị từ chối | PASS | 4 dòng `/api/push/*` (`authenticated`, khách 401) trong `matrix.ts`; ghi cần `Idempotency-Key`; mỗi tài khoản chỉ xem/xóa đăng ký của mình (`backend/test/web/push.test.ts`) |
| 4 | Route công khai chỉ là trang, tệp PWA, view khách và đăng nhập/phiên | PASS | Danh sách `public` trong `matrix.ts`: `/`, `/dashboard`, `/mobile`, `/app*`, `/trust`, `/ca.crt`, `/sw.js`, `/manifest.webmanifest`, `/icons/*`, `/health`, `/api/network`, `/api/public/devices`, `/api/public/mode` (gói HD: chỉ `{ demo }`, đúng hoặc sai), `/api/auth/*` |
| 5 | `/health` và `/api/network` không lộ thông tin riêng | PASS | `main.ts`: `/health` chỉ trả trạng thái, giao thức, cổng MQTT; `/api/network` chỉ trả IP LAN và tên mDNS cho client cùng mạng riêng, qua tunnel trả danh sách rỗng |
| 6 | `/__test/*` chỉ có khi `AIOT_E2E=1` và chỉ nhận yêu cầu trực tiếp trên máy | PASS | `matrix.test.ts` ("test-only routes exist only with AIOT_E2E=1"); `web/testing/test-clock.controller.ts` kiểm lại cờ và socket loopback, không qua proxy |
| 7 | `check:public`: bản build công khai không có IP LAN, tên tunnel, khóa PEM, khóa Gemini, JWT, tên biến bí mật (kể cả `VAPID_PRIVATE_KEY`), địa chỉ Ollama/bridge, hook test, mật khẩu (chỉ cho phép mật khẩu tài khoản demo `demo1234` ghi trong README; mật khẩu chủ e2e bị chặn) | PASS | `scripts/check-public.mjs` chạy trong `npm run check`; quy tắc kiểm ở `backend/test/web/check-public.test.ts` |
| 8 | Phản hồi cho khách (REST và live, cả qua tunnel) không có khóa, token thiết bị, transcript hay địa chỉ LAN | PASS | `backend/test/security/ws-public.test.ts` ("check:public for responses"); snapshot khách theo danh sách khóa công khai |
| 9 | WebSocket: kiểm Origin, view khách, token sai/thu hồi, sự kiện chủ chỉ cho tài khoản; `/aiot` giữ token thiết bị riêng | PASS | `ws-public.test.ts` ("WebSocket matrix") |
| 10 | Cookie phiên `HttpOnly; Secure; SameSite=Strict; Path=/api/auth/web`, không nằm trong body; access token chỉ trong bộ nhớ | PASS | `backend/test/security/session.test.ts`; `frontend/e2e/security.spec.ts` (không có token trong storage hay JavaScript) |
| 11 | Refresh xoay vòng, dùng chung khi đồng thời; dùng lại cookie cũ thu hồi cả phiên | PASS | `session.test.ts` ("refresh rotates the cookie…") |
| 12 | Origin/CSRF cho thao tác dùng cookie; origin LAN và tunnel tách biệt | PASS | `session.test.ts` ("Origin/CSRF…"); `backend/test/e2e/pwa.e2e.ts`; không bật CORS (`main.ts`) |
| 13 | Đăng xuất thu hồi phiên, token cũ 401, đóng live, gọi hook Push | PASS | `session.test.ts` ("logout…") |
| 14 | Giới hạn đăng nhập 5 lỗi/tên+IP, 20 lỗi/IP → 429; thiết lập chủ lần đầu chỉ trên máy | PASS | `session.test.ts` ("login limits…") |
| 15 | Tài khoản cũ member/guest không giữ phiên cũ để tăng quyền | PASS | `session.test.ts` ("an old member/guest account…") |
| 16 | Token không nằm trong URL hay log yêu cầu | PASS | Không có đọc token từ query; không log `req.url`; từ chối token ESP32 chỉ ghi độ dài header (`aiot.gateway.ts`) |
| 17 | Khóa và bí mật không nằm trong repo (VAPID, CA, `.env`, SQLite) | PASS | `git ls-files` không có `.env`, `data/`, `.pem`, `.key`, `aiot.sqlite`; chỉ `database.service.ts` nhắc chỗ để khóa VAPID (thư mục `data`, ngoài git) |
| 18 | CSP cho app và trang cũ | PASS | `app-shell.ts` `APP_CSP` (`script-src 'self'`, `connect-src 'self'`, `frame-ancestors 'none'`); `main.ts` `PAGE_CSP` cho trang cũ |
| 19 | Giới hạn kích thước và độ dài: lệnh gõ ≤ 400 ký tự, luật ≤ 20/thiết bị (văn bản ≤ 200), lịch ≤ 50, hẹn giờ ≤ 20, khung PCM ≤ 4096 byte và giới hạn tốc độ trên `/aiot`, số client live | PASS | `main.ts`, `rules/schema.ts`, `schedules.service.ts`, `aiot.gateway.ts`, `network/live.ts` |
| 20 | Lịch và luật đi qua `DeviceControlService` (cùng đường đã kiểm quyền, có ACK) | PASS | `schedules.service.ts`, `rules.service.ts` gọi `setLed` với actor `system` |
| 21 | Log vận hành không ghi nội dung hội thoại | FAIL (Trung bình, chấp nhận có điều kiện) | Xem L1 |
| 22 | Log vận hành không ghi endpoint Push; API không trả endpoint hay khóa đăng ký; chỉ trả khóa VAPID công khai | PASS | `push.service.ts`: log chỉ có id đăng ký, số lượng và mã HTTP, lỗi endpoint ghi "endpoint refused"; `publicKey()` chỉ trả `publicKey`; khóa ở `data/push-vapid.json` (ngoài git) |
| 24 | Endpoint Push chống SSRF: chỉ HTTPS 443 của FCM/Mozilla/WNS/Apple, chặn IP nội bộ sau phân giải DNS, không theo chuyển hướng | PASS | `push/endpoint.ts`, `push/sender.ts`; `push.test.ts` |
| 23 | Giới hạn tốc độ gửi lệnh REST theo tài khoản | GHI CHÚ (Thấp) | Xem L2 |

**Tóm tắt:** 23 PASS, 1 FAIL mức Trung bình (Dev chấp nhận có điều kiện), 2 ghi chú mức Thấp (L2, L3). Không có lỗi Chặn hay Cao.

**L3 · Thấp (ghi chú) · Quyền 600 của khóa VAPID không có tác dụng trên Windows.** Node bỏ qua mode trên NTFS; tệp được bảo vệ bằng quyền thư mục người dùng chứa `backend\data`. Không đưa thư mục này cho người khác (như L1).

## Lỗi và ghi chú

**L1 · Trung bình · Log có nội dung hội thoại (có từ trước web app, chưa sửa).**
- `backend/src/aiot/aiot.gateway.ts`: `[AI Decision] Transcript: "…" | Intent: "…" | Reply: "…"` mỗi lượt nói.
- `backend/src/aiot/aiot.service.ts`: `Low ASR confidence …: asking to repeat "<80 ký tự đầu>"`.
- `aiot.gateway.ts`: `[Timer] … due …: <nhãn hẹn giờ>` (nhãn do người dùng gõ).
- Phạm vi: chỉ ở `backend\logs` trên laptop, không phục vụ qua web hay tunnel. Nội dung này cũng đã lưu trong SQLite (màn Hội thoại).
- Lý do chưa sửa: `scripts/xem-giong-noi.ps1` (công cụ xem giọng nói của chủ) đọc đúng dòng `[AI Decision]`; bỏ dòng này làm hỏng công cụ, và cả hai file thuộc luồng giọng nói, ngoài phạm vi QA.
- **Quyết định của Dev (03/12): Trung bình, chấp nhận có điều kiện; không sửa code.** Điều kiện: không đưa thư mục `backend\logs` vào repo, tunnel hay bản sao lưu chia sẻ; không gửi file log cho người khác (đã ghi trong `OPERATIONS.md` mục 10 và đầu `CHECKLIST-CHU.md`).
- Khuyến nghị cho sau: cờ `LOG_CONVERSATION=false` để bỏ nội dung khỏi các dòng trên (mặc định giữ như cũ để `xem-giong-noi.ps1` còn chạy).

**L2 · Thấp · Không có giới hạn tốc độ lệnh REST theo tài khoản.**
- Mã gốc trên `main` cũng không có. Giảm thiểu: mọi lệnh cần đăng nhập; board xử lý từng lệnh một (đang bận thì trả `DEVICE_BUSY`); `Idempotency-Key` chống gửi trùng; lệnh gõ ≤ 400 ký tự; luồng `/aiot` có giới hạn tốc độ riêng.

## Việc còn lại

- Phần Push: đã rà xong sau khi PS merge (dòng 3, 22, 24).
- L1: đã quyết (chấp nhận có điều kiện); làm cờ `LOG_CONVERSATION` khi có thời gian.
