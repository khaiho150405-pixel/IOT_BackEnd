# Tiến độ gói HD (demo không cần mạch + bàn giao)

Nhánh `web/hd` (từ `feature/web-app` 2f7bd8b), thư mục `wt-aiot/web-nb`.

- [x] Backend demo: `backend/scripts/demo-server.mjs` (backend thật qua tsx + ESP32 giả + Ollama/bridge giả, thư mục `backend/.demo/`, cổng 3200/3543, MQTT và mDNS tắt), tái dùng `e2e-server.mjs` (môi trường, watchdog, tắt êm qua IPC).
- [x] `npm run demo` (`scripts/demo.mjs`): kiểm Node ≥ 22 và `node_modules`, tự build frontend khi cũ (`scripts/build-if-stale.mjs`), in URL, LAN, tài khoản demo; Ctrl+C tắt êm.
- [x] Dữ liệu mẫu `backend/src/web/demo/` (chỉ khi `AIOT_DEMO=1` và DB nằm trong thư mục `.demo`): 7 ngày cảm biến có 3 khoảng trống, 15 lượt hội thoại, 2 lịch đèn, 1 luật, 4 cảnh báo đã đóng + 1 cảnh báo "Độ ẩm cao" thật (phòng giả ẩm 87 %), 2 hẹn giờ mỗi lần chạy.
- [x] `GET /api/public/mode` → `{ demo }` (thêm dòng ma trận quyền); banner "Chế độ demo: thiết bị giả lập" và gợi ý tài khoản ở trang đăng nhập.
- [x] check:public: luật "Mật khẩu", chỉ cho phép mật khẩu demo.
- [ ] Unit test, e2e smoke `frontend/e2e/demo.spec.ts`.
- [ ] Bàn giao: README mục Web app, `Khoi-dong-AIoT.bat` tự build, KHOI-DONG-THU-CONG.md, `.env.example`, OPERATIONS.
- [ ] `npm run check` xanh.
