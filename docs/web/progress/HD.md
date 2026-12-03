# Tiến độ gói HD (demo không cần mạch + bàn giao)

Nhánh `web/hd` (từ `feature/web-app` 2f7bd8b), thư mục `wt-aiot/web-nb`.

- [x] Backend demo: `backend/scripts/demo-server.mjs` (backend thật qua tsx + ESP32 giả + Ollama/bridge giả, thư mục `backend/.demo/`, cổng 3200/3543, MQTT và mDNS tắt), tái dùng `e2e-server.mjs` (môi trường, watchdog, tắt êm qua IPC). Khi tắt: dừng backend trước rồi mới đóng ESP32 giả (không ghi cảnh báo "ESP32 mất kết nối" mỗi lần tắt).
- [x] `npm run demo` (`scripts/demo.mjs`): kiểm Node ≥ 22 và `node_modules`, tự build frontend khi cũ (`scripts/build-if-stale.mjs`), báo cổng bận rõ ràng, in URL, địa chỉ LAN, tài khoản demo; Ctrl+C tắt êm; `--reset`, `--port`, `--https-port`, `--host`, `--data-dir`, `--no-build`, `--log`.
- [x] Dữ liệu mẫu `backend/src/web/demo/` (chỉ khi `AIOT_DEMO=1` và DB nằm trong thư mục `.demo`): 7 ngày cảm biến có 3 khoảng trống, 15 lượt hội thoại (mic/gõ, intent, độ trễ), 2 lịch đèn kèm lần chạy, 1 luật kèm lần chạy, 4 cảnh báo đã đóng + 1 cảnh báo "Độ ẩm cao" đang mở thật (phòng giả ẩm 87 %, `ALERT_HOLD_S=15`), 2 hẹn giờ mỗi lần chạy, 3 bài nhạc mẫu.
- [x] `GET /api/public/mode` → `{ demo }` (thêm dòng ma trận quyền); dải "Chế độ demo: thiết bị giả lập" và gợi ý tài khoản ở trang đăng nhập.
- [x] check:public: luật "Mật khẩu" (chỉ cho phép `demo1234`; chặn mật khẩu chủ e2e).
- [x] Đã thử tay: chạy 3 lần liên tiếp trên cùng `backend/.demo` (dữ liệu giữ nguyên, không seed lại, tắt êm ~0,1 s); API: cảm biến 24h/7d, hội thoại, lịch, hẹn giờ, luật, cảnh báo, nhạc, đèn có ACK, `/api/public/mode` qua HTTPS.
- [x] Unit: `backend/test/web/demo.test.ts`, `build-if-stale.test.ts`, `check-public.test.ts` (thêm ca), `frontend/src/app/demo.test.tsx`. E2E: `frontend/e2e/demo.spec.ts` (chỉ project 390).
- [x] Bàn giao: README (mục Web app: cài, demo, chạy thật), `Khoi-dong-AIoT.bat` tự build (đoạn build chạy thử riêng bằng bản sao thay supervisor bằng `echo`), KHOI-DONG-THU-CONG.md, `backend/.env.example` mục Web app (tiếng Việt), OPERATIONS 1/1b, CHECKLIST bước 0, CONTRACTS, SECURITY, SECURITY-REVIEW, ACCEPTANCE.
- [x] Kiểm (2026-12-03). `npm run check` trọn bộ bị Claude Code dừng giữa chừng vì máy thiếu RAM (không phải lỗi test), nên theo điều phối chạy từng bước riêng, tắt hết sau mỗi bước:
  1. lint + typecheck backend/frontend: xanh.
  2. unit backend: 220/220 (sửa `app-shell.test.ts`: đếm 12 module vì thêm DemoModule).
  3. unit frontend: 154/154 (18 tệp).
  4. build frontend + backend: xanh. check:public: sạch.
  5. e2e backend: 4/4 (dưới khóa `.e2e.lock`).
  6. e2e frontend `--project=390 --workers=1`: 59/59 (gồm `demo.spec.ts`), 6,8 phút.

## Lệch so với yêu cầu

- `Khoi-dong-AIoT.bat` build cả backend (`backend/dist`) chứ không chỉ web app: `.bat` chạy `dist/src/main.js`, nên chỉ build frontend thì bạn cùng nhóm vẫn chạy backend cũ sau `git pull`. Máy mới clone chưa có `node_modules` thì `.bat` tự `npm ci`; thư viện đã cài thì không bao giờ tự xóa/cài lại (chỉ nhắc `npm install` khi `package-lock.json` mới hơn), vì `npm ci` xóa `node_modules` trước, mất mạng là hỏng hệ thống đang chạy được.
- Mật khẩu demo nằm trong bản build (gợi ý ở trang đăng nhập, chỉ hiện khi máy chủ báo chế độ demo), nên `check:public` có danh sách trắng đúng một chuỗi `demo1234`.
- Cảnh báo "đang mở" không ghi sẵn vào DB (backend đóng cảnh báo cảm biến cũ khi khởi động lại); thay vào đó phòng giả ẩm hơn ngưỡng nên cảnh báo mở thật sau 15 giây.
