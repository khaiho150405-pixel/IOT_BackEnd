# Tiến độ gói DK (Phòng + điều khiển)

Nhánh web/dk (tách từ feature/web-app ec3f21d). Chạy lại: `npm ci` trong backend/ và frontend/ nếu thiếu node_modules; đặt `NPM_CONFIG_CACHE=F:/npm-cache-aiot`, `PLAYWRIGHT_BROWSERS_PATH=F:/playwright-browsers-aiot`, `AIOT_E2E_LOCK=F:/HK1_Nam04/IOT/.e2e.lock`, rồi `npm run check` ở gốc (e2e 390 px).

## Thiết kế
- Backend: `web/device-control/diagnostics.ts` (BootTracker thuần, test riêng) + bảng `web_device_diagnostics`, `web_device_boots` (migration 0020); `DeviceControlService` (setLed/playTrack/stopMusic/submitText); gateway thêm `playMusic`/`stopMusic`/`musicTracks`/chẩn đoán; `web/music` có 3 route mới; LED/text cũ đi qua service và có `@Idempotent()`.
- Frontend: `features/room` (màn Phòng, route "/"), `features/control` (đèn, nhạc, lệnh gõ).

## Đã xong
(đang làm)

## Bước kế
Backend → unit → UI → e2e room/control ở 390 → chụp ảnh → check gốc.
