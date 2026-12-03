# Tiến độ gói LG (màn Nhật ký, theo yêu cầu giảng viên)

Nhánh `web/lg` (từ `web/ui-a` 1f9e0c6), thư mục `wt-aiot/web-lg`. Hợp đồng API: `docs/web/CONTRACTS.md` mục "Nhật ký (gói LG)"; bảo mật: `docs/web/SECURITY.md` mục 7.

## Bước 1: backend

- [x] Module `backend/src/web/logs/` (đăng ký `LogsModule` trong `src/web/index.ts`):
  - `query.ts`: ba tab (`actions`, `device`, `system`), mức, nguồn, `from/to`, `q`, cursor `(thời điểm, id)`, `newer` cho theo dõi trực tiếp, `limit` 1–100, CSV ≤ 5000 dòng (BOM, chặn công thức).
  - `sources.ts`: gộp nhiều bảng theo cùng cursor (audit, lần chạy lịch, lần chạy luật, cảnh báo mở/đóng, sự kiện thiết bị, lần khởi động lại); id có tiền tố nguồn nên cùng thời điểm vẫn ổn định; tìm theo chữ tiếng Việt có dấu (hàm `aiot_lower` cho sql.js), theo nhãn ("bật đèn" ra `led:on`), kiểm lại sau redact.
  - `system-log.ts`: bộ đệm vòng 2000 dòng bọc `console.*` (vẫn in như cũ), phân loại nguồn (backend, esp32, bridge, ollama, tts, voice, mqtt, auth, db), đánh dấu dòng hội thoại `private`.
  - `redact.ts`, `log-files.ts` (chặn path traversal, chỉ đọc 2 MB cuối), `logs.service.ts` (ghi sự kiện ESP32, lý do mất kết nối lấy từ dòng log heartbeat/close, ACK timeout từ audit, dòng trạng thái Ollama/bridge/TTS khi đổi trạng thái, thông báo live có throttle), `logs.controller.ts`, `demo.ts`.
- [x] Migration `0100_device_events` (bảng `web_device_events`, xóa dòng > 90 ngày khi khởi động).
- [x] Live: loại sự kiện mới `log.line` (`refId` = tab, `deviceId: null`, không nội dung), tối đa 1 lần / 1,5 s mỗi tab.
- [x] Ma trận quyền: 4 dòng `audit:view` (khách/token thu hồi 401).
- [x] Demo: `scripts/demo-server.mjs` ghi tệp mẫu vào `.demo/logs` (`voice-bridge.log`, `backend-truoc.log`) và đặt `AIOT_LOG_DIR`; `src/web/logs/demo.ts` ghi 8 sự kiện thiết bị, 2 lần khởi động lại, 8 thao tác (một lần) và 10 dòng hệ thống mẫu (mỗi lần chạy). Chế độ demo không bao giờ đọc `backend/logs` thật.
- [x] Unit `backend/test/web/logs.test.ts` (11 test): redact (token, cookie, Authorization, JWT, khóa Gemini, VAPID, endpoint Push, mật khẩu, biến môi trường bí mật), path traversal, giới hạn trang/CSV, bộ đệm console, gộp và phân trang tab Thao tác, tab Thiết bị, tab Hệ thống + theo dõi, tệp log, seed demo, HTTP 401/200 + live chỉ tới chủ.

### Sửa ngoài `src/web/logs/**` (đều nhỏ)

| Tệp | Thay đổi | Lý do |
|---|---|---|
| `backend/src/auth/auth.service.ts` | +10 dòng: `onAudit(listener)`, gọi sau khi ghi audit | thông báo live tab Thao tác, bắt ACK timeout cho tab Thiết bị |
| `backend/src/web/live/live-events.ts` | 2 dòng: thêm `'log.line'` vào loại sự kiện | sự kiện live của màn Nhật ký |
| `backend/.gitignore` | +1 dòng `!/src/web/logs/` | dòng `logs/` (log của supervisor) đang làm git bỏ qua thư mục module |
| `backend/test/web/app-shell.test.ts` | 1 dòng: đếm 13 module | thêm `LogsModule` |
| `backend/src/web/index.ts` | đăng ký `LogsModule` | |

### Kết quả kiểm (2026-12-03)

- lint backend: xanh. typecheck backend: xanh.
- unit backend: 231 test; 229–231 qua tùy tải máy. Hai test khởi động tiến trình thật có hạn giờ (`gateway.test.ts` "actual NestJS bootstrap" hạn 15 s, `network.test.ts` HTTPS) đỏ khi một worker khác đang chạy e2e cùng lúc; chạy riêng đều qua (13,0 s và 11,6 s). Lần chạy cả bộ lúc máy rảnh hơn: 230/231, test bootstrap 15,2 s (vượt 15 s), kể cả khi tạm gỡ `LogsModule`. Test real-app ban đầu của `logs.test.ts` (khởi động cả AppModule) làm test đó chậm thêm nên đã thay bằng Nest tối thiểu + LiveHub thật.

- Chạy thử demo thật (dưới khóa `.e2e.lock`, cổng ngẫu nhiên, thư mục `.demo` riêng trong scratchpad, tắt sau khi xong): khách 401; Thao tác 22 mục (info/warn/error; web, app, voice, schedule, rule, alert); Thiết bị 11 mục (connection, boot, ack; có `error` brownout); Hệ thống 20 dòng (esp32, backend, bridge, tts, voice, ollama); 2 tệp mẫu đọc được, `..%2F..%2F.env` 404; CSV 200; bật đèn rồi gọi `newer=` nhận đúng "Bật đèn ok"; không có token hay mật khẩu demo trong mọi phản hồi.

## Bước 2: frontend

Rebase lên `feature/web-app` 0391d17 (UI-A, B2, B3, B4): không xung đột.

- [x] `frontend/src/features/logs/`: `LogsPage` (route `/nhat-ky`, `requiresLogin`; tài khoản không phải chủ thấy "Chỉ chủ xem được Nhật ký" và không gọi API), `format.ts`, `nav.ts` (`ownerOnly`, tab "Thêm", order 90), `routes.tsx`; đăng ký trong `src/app/registry.ts` (chỉ thêm mục/tuyến).
- [x] Ba tab theo `?tab=thao-tac|thiet-bi|he-thong`; lọc mức (nút bật/tắt, có icon), nguồn, từ ngày/đến ngày (trên điện thoại nằm sau "Lọc thêm" để dòng đầu hiện ngay màn đầu), tìm chữ, "Tải thêm" theo cursor, "Theo dõi trực tiếp" (công tắc, chấm nhấp nháy, dòng mới lên đầu có nhãn "Mới", tắt khi rời màn), "Xuất CSV" đúng bộ lọc. Tab Hệ thống đọc thêm tệp log (`/api/logs/files/:name`). Dòng: thời điểm, Badge mức kèm icon, nguồn, nội dung xuống dòng gọn, chi tiết/nội dung dài thu gọn trong `<details>`; dòng hội thoại có nhãn "Hội thoại, chỉ chủ xem". Bốn trạng thái: đang tải, chưa có dữ liệu/không khớp, mất kết nối, thiếu quyền.
- [x] `src/components/ui/tabs.tsx`: Tabs theo API shadcn, không cần Radix (chưa có gói `@radix-ui/react-tabs`; không thêm dependency).
- [x] Unit `src/features/logs/logs.test.tsx` (7): query, gộp trang, lọc/tìm/tải thêm/đổi tab, theo dõi trực tiếp (chỉ tab đang mở, tắt thì gỡ lắng nghe), tệp log và dòng riêng tư, chỉ chủ, các trạng thái.
- [x] E2E `frontend/e2e/logs.spec.ts` (project 390): khách không thấy mục, `/nhat-ky` cần đăng nhập, 5 API trả 401; chủ vào qua "Thêm", ba tab có dòng (bật/tắt đèn, ngắt/nối và khởi động lại ESP32 giả với lý do brownout), lọc mức và nguồn, tìm "tắt đèn", CSV tải về đúng tên và tiêu đề, theo dõi trực tiếp nhận dòng mới không tải lại trang, không cuộn ngang, đích chạm đủ lớn, axe, không có access token/mật khẩu/cookie trong DOM.
- [x] Demo thật (`startDemo`, thư mục `.demo` riêng, cổng ngẫu nhiên, tắt sau khi chụp): Thao tác 22 dòng, Thiết bị 11, Hệ thống 20; không cuộn ngang ở 390 và 1280. Ảnh: `F:/HK1_Nam04/IOT/demo-screenshots/v2/nhat-ky-{thao-tac,thiet-bi,he-thong}-{390,1280}-sau.png` (màn mới nên không có ảnh "trước").

### Kết quả kiểm (2026-12-03, tuần tự)

- frontend: typecheck xanh, lint xanh, unit 167/167 (21 tệp), build xanh.
- backend sau rebase: typecheck xanh, lint xanh, unit 231/231.
- e2e 390 `--workers=1` dưới khóa `.e2e.lock`: `logs.spec.ts` 2/2.

### Lệch yêu cầu

- (Đã xử lý theo quyết định của Dev, xem mục dưới) API Nhật ký ban đầu cho mọi tài khoản đăng nhập.
- Tabs tự viết theo API shadcn thay vì bản Radix (chưa có gói, không được thêm dependency).

## Khóa API chỉ cho chủ (quyết định của Dev)

- [x] `OwnerOnlyGuard` (`backend/src/web/logs/owner.guard.ts`, `@UseGuards` trên `LogsController`): cả 4 route `/api/logs*` chỉ cho role `owner`; tài khoản khác (role `admin`) 403 `FORBIDDEN` và ghi audit `denied`; chưa đăng nhập vẫn 401 (AuthGuard). Không đổi `audit:view` của route khác.
- [x] Live: `canReceive(event, role)` trong `web/live/live-events.ts` (+4 dòng); `LiveHub.broadcast` (+1 dòng) và `GET /api/live/events` (2 dòng) bỏ `log.line` với role khác `owner`.
- [x] Ma trận: 4 dòng logs `{ anon: 401, account: 403, owner: 200 }` (tệp không có: owner 404); mô tả WS_MATRIX.
- [x] Unit `logs.test.ts`: tài khoản do chủ tạo (role admin) nhận 403 `FORBIDDEN` ở 5 đường dẫn, socket của nó không nhận `log.line`, `/api/live/events` của nó không có `log.line` (của chủ có).
- [x] E2E `logs.spec.ts`: chủ tạo tài khoản thành viên qua `POST /api/users`; tài khoản đó nhận 403 ở 5 API, đăng nhập bằng form thì "Thêm" không có Nhật ký, `/app/nhat-ky` hiện "Chỉ chủ xem được Nhật ký". Frontend không phải sửa (mục `ownerOnly` và màn đã chặn role khác).
- [x] Kiểm (tuần tự): backend typecheck/lint xanh, unit 231/231 (ma trận bảo mật 11/11); frontend typecheck/lint xanh, unit 167/167; e2e 390 `--workers=1` dưới khóa: `logs.spec.ts` 3/3.
