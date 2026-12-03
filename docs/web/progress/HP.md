# Tiến độ gói HP (HG + PW gộp: hẹn giờ, lịch đèn; PWA, chuyển URL, ngoại tuyến)

Nhánh web/hp (rebase lên feature/web-app 0b66852, có MT và HT). Chạy lại: `npm ci` trong backend/ và frontend/ nếu thiếu node_modules; đặt `NPM_CONFIG_CACHE=F:/npm-cache-aiot`, `PLAYWRIGHT_BROWSERS_PATH=F:/playwright-browsers-aiot`, `AIOT_E2E_LOCK=F:/HK1_Nam04/IOT/.e2e.lock`, rồi `npm run check` ở gốc (e2e 390 px).

## HG: thiết kế
- `web/schedules/next-run.ts`: tính lần chạy kế thuần (Asia/Ho_Chi_Minh = UTC+7 cố định, không DST), một lần (`date`) hoặc theo thứ (`days`).
- Bảng `web_schedules`, `web_schedule_runs` (migration 0050). Id lần chạy `<lịch>@<giờ đến hạn ISO>` là khóa chính: chèn được mới chạy, nên một lần kích hoạt không bao giờ chạy hai lần (hai tick, khởi động lại, hai tiến trình).
- `ScheduleService`: CRUD có `version` (sai → 409 `VERSION_CONFLICT`, cập nhật so-và-đặt theo version), bộ thực thi trong NestJS kiểm mỗi giây theo `WebClock` (đồng hồ e2e), chạy khi mọi tab đóng. Khởi động lại: lần chạy còn `running` → "Chưa xác nhận" (không gửi lại), lần đã quá hạn → "Bỏ lỡ", không bù; trễ quá 1 phút khi đang chạy cũng là "Bỏ lỡ". Đèn qua `DeviceControlService.setLed` (actor `system`, requestId = id lần chạy). Offline → thất bại, không phát lại. Mất ACK → "Chưa xác nhận", đối chiếu đèn khi board báo trạng thái. Sự kiện live `schedule.changed`/`schedule.ran`.
- Hẹn đếm ngược: `GET/POST /devices/:id/timers`, `DELETE .../timers/:timerId` bọc `TimerStore` (giữ tệp JSON và chính sách bù 10 phút); thêm đúng một hàm `TimerStore.cancelOne`.
- Frontend `features/schedules`: màn Lịch (`/lich`, tab Lịch): hẹn đếm ngược (đặt, còn lại, hủy), lịch đèn mới (xem trước hành động, múi giờ, lần chạy kế theo giờ máy chủ), danh sách lịch (lần chạy kế, kết quả/lý do, tạm dừng/bật lại, xóa), lần chạy gần đây. Khóa thay đổi khi mất máy chủ hoặc thiếu quyền; Idempotency-Key theo bản nháp nên bấm hai lần cùng nội dung không tạo hai lịch.

## PW: thiết kế
- `network/pwa.ts`: `appServiceWorker(build)` và `appBuildId(dir)` (băm `public/app/index.html`). `main.ts` chỉ đổi khối `/sw.js`: `WEB_APP_ROOT=app` phục vụ worker mới, `legacy` phục vụ worker cũ (quay lui một lần khởi động lại; worker nào kích hoạt cũng xóa cache của bên kia).
- Worker mới: một cache `aiot-app-<build>` chỉ có `/app/`, `/app/assets/*`, manifest, icon; chỉ xét GET cùng origin; `/api/*`, `.csv`, `/sw.js` luôn đi mạng, không lưu. Điều hướng `/app/*` mạng trước rồi vỏ đã cache; `/`, `/dashboard`, `/mobile` mất mạng thì chuyển `/app/`. Bản mới chờ tới khi người dùng bấm "Tải lại".
- `frontend/src/pwa`: đăng ký `/sw.js` (scope `/`, chỉ ngữ cảnh an toàn), thêm thẻ manifest và `apple-touch-icon` bằng JS (không sửa `index.html` của NF), dải DOM "Có bản mới · Tải lại" (ngoài React), kiểm cập nhật khi quay lại tab và mỗi 30 phút.
- Ngoại tuyến và "Chưa gửi" dùng sẵn `useCommand`/`controlLock` của NF/DK; PW chỉ thêm vỏ cache và test.
- `docs/web/OPERATIONS.md` (mới): chuyển URL và quay lui, service worker, ngoại tuyến, LAN, tunnel và origin riêng.

## Đã xong
- HG: backend + migration + ma trận quyền (7 dòng), unit `test/web/schedules.test.ts` (7: lần chạy kế, qua nửa đêm, cuối tuần, một lần, khóa duy nhất với hai bộ chạy, khôi phục/Bỏ lỡ, offline/Chưa xác nhận/đối chiếu, 409), e2e backend `test/e2e/schedules.e2e.ts` (đóng tab, khởi động lại trước giờ chỉ một lần chạy, offline, 409, hẹn), frontend unit 6, e2e `schedules.spec.ts` (3). `npm run check` xanh (unit backend 166, frontend 106, e2e 390: 31/31). Ảnh `frontend/e2e-screenshots/390-lich.png`, `390-lich-ket-qua.png`.

- PW: unit `src/pwa/pwa.test.ts` (3: báo bản mới khi đã có worker cũ, lần cài đầu không báo và không tự tải lại, dải có chữ và nút); e2e backend `test/e2e/pwa.e2e.ts` (`/sw.js` và trang theo cờ qua app → legacy → app; proxy giả hai host LAN/tunnel có `X-Forwarded-Proto: https`: cookie chỉ theo host, Origin chéo 403, đăng xuất tunnel không đụng phiên LAN, worker không chứa host); e2e `pwa.spec.ts` (4: chặn mọi host ngoài localhost còn 0 yêu cầu ra ngoài, Cache Storage không có `/api/*`, mất máy chủ vỏ vẫn mở và điều khiển khóa, mạng lại + tải lại tab không gửi trùng lệnh đèn, hai origin localhost/127.0.0.1 tách phiên và service worker).

- Sau rebase lên 0b66852: `npm run check` gốc xanh: lint, typecheck, unit backend 174/174, unit frontend 123/123, e2e backend 4/4 (cũ, DK, HG, PW), e2e 390: 40/40.

## Lệch PLAN
- `backend/src/aiot/timers.ts`: thêm một hàm `cancelOne` (hủy một hẹn theo id) vì `TimerStore` chỉ có hủy theo loại; không đổi phần còn lại và tệp JSON.
- Test ngoài danh sách đường dẫn (PLAN chỉ ghi spec frontend): `backend/test/web/schedules.test.ts`, `backend/test/e2e/schedules.e2e.ts`, `backend/test/e2e/pwa.e2e.ts`.
- Ca "khởi động lại trước giờ" chạy ở e2e backend (restart thật của e2e-server) chứ không ở Playwright, để không khởi động lại backend dùng chung của bộ Playwright.
- Dải "Có bản mới" chỉ có unit test (e2e cần đổi bản build giữa chừng).

## Còn lại
- 360/1440 px chưa chạy (chế độ nhanh). Thử điện thoại thật, CA và tunnel thật thuộc nghiệm thu tay.
