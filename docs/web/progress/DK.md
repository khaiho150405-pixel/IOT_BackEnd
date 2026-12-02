# Tiến độ gói DK (Phòng + điều khiển)

Nhánh web/dk (rebase lên feature/web-app d7ad4cc, có BM). Chạy lại: `npm ci` trong backend/ và frontend/ nếu thiếu node_modules; đặt `NPM_CONFIG_CACHE=F:/npm-cache-aiot`, `PLAYWRIGHT_BROWSERS_PATH=F:/playwright-browsers-aiot`, `AIOT_E2E_LOCK=F:/HK1_Nam04/IOT/.e2e.lock`, rồi `npm run check` ở gốc (e2e 390 px).

## Thiết kế
- Backend: `web/device-control/diagnostics.ts` (bộ theo dõi boot thuần) + bảng `web_device_diagnostics`, `web_device_boots` (migration 0020); `DeviceControlService` (setLed/playTrack/stopMusic/submitText, audit, ánh xạ lỗi); gateway thêm `playMusic`/`stopMusic`/`musicTracks`, ACK muộn sửa lại trạng thái đèn, giữ mẫu cuối khi ESP32 offline; `web/music` có 3 route mới (`@Require` + `@Idempotent({required:true})`); LED/text cũ đi qua service và có `@Idempotent()` tùy chọn.
- Frontend: `features/room` (màn Phòng, route "/", chẩn đoán cho chủ), `features/control` (đèn, nhạc, lệnh gõ, khóa điều khiển theo từng lý do).

## Đã xong
- Backend, migration, ma trận quyền (3 dòng), unit test (diagnostics 10), e2e backend `device-control.e2e.ts`.
- Frontend: Phòng + điều khiển, 26 unit test mới (control 18, room 7, errors 1), e2e `room.spec.ts` (6), `control.spec.ts` (9).
- `npm run check` gốc xanh (e2e 390: 28/28).

## Còn lại
- HT điền `ConversationLinkSlot` (features/control) để liên kết sang lượt hội thoại.
- 360/1440 px chưa chạy (chế độ nhanh).
