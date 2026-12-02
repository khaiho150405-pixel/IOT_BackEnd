# Nghiệm thu Mức 1 (G1)

Bằng chứng tự động cho từng ca SPEC 8 của Mức 1, và phần còn lại thuộc checklist của chủ (SPEC 9, PLAN mục 7).
Mọi số đo dưới đây chạy trên laptop phát triển, backend giả lập (`backend/scripts/e2e-server.mjs`, cổng ngẫu nhiên, ESP32 giả lập, Ollama/bridge giả), không phải board thật.

- **Trình duyệt:** Chromium 159.0.8154.6 (Playwright, `frontend/e2e-screenshots/chromium-version.txt`).
- **Kích thước:** project Playwright `360`, `390` (điện thoại, cảm ứng) và `1440` (PC).
- **Nhánh:** `web/g1`, rebase trên `feature/web-app` (d82011d).
- **Chạy lại:**
  - Toàn bộ, 390: `npm run check`.
  - Toàn bộ, 3 kích thước: `npm run check:full`.
  - Chỉ nghiệm thu: `cd frontend && npm run build && npx playwright test e2e/acceptance`.
  - Mọi lệnh trên cần giữ khóa e2e (`AIOT_E2E_LOCK`).

## Kết quả

| Ca SPEC 8 | Bằng chứng tự động | Kết quả | Còn lại cho chủ |
|---|---|---|---|
| E2E responsive | `e2e/acceptance/flow.spec.ts` (bên dưới); `smoke.spec.ts` "bố cục đúng kích thước"; `pwa.spec.ts` "có mạng lại và tải lại tab không gửi trùng lệnh"; `control.spec.ts` "bấm đúp chỉ gửi một lệnh" | Xanh ở 360, 390, 1440 | Một lần thử điện thoại thật (SPEC 9, bước 2) |
| Quyền và phiên | Backend: `test/security/matrix.test.ts` (ma trận REST: khách, token thu hồi/hỏng, tài khoản, chủ), `session.test.ts` (refresh xoay vòng, logout, giới hạn đăng nhập 429, Origin), `ws-public.test.ts` (live khách, check:public: 0 khóa, token thiết bị, transcript). Frontend: `security.spec.ts`, `smoke.spec.ts` (đăng nhập, sai mật khẩu, đăng xuất xóa dữ liệu riêng) | Xanh, frontend chạy cả 3 kích thước | (không có) |
| Dữ liệu, hẹn và phục hồi | `environment.spec.ts` (fixture biết trước: biểu đồ, bảng, CSV cùng điểm, mốc, min/max/TB, khoảng trống, 24h và 7d); `conversations.spec.ts` (10 lượt, khởi động lại, tìm lượt đầu bằng từ khóa và intent, ASR "Không áp dụng"); `schedules.spec.ts` + backend `schedules.e2e.ts` (khởi động lại trước giờ chỉ chạy một lần, offline lúc đến hạn ghi thất bại, chạy khi đóng tab) | Xanh ở 390 (`npm run check`). Ở 3 kích thước: xanh, trừ một ca nêu ở "Chưa xong" | (không có) |
| Độ trễ hiển thị | `e2e/acceptance/latency.spec.ts` (chế độ đo `/app/?do-tre=1`), `e2e/acceptance/offline.spec.ts` (phát hiện offline) | p95 513 ms ≤ 1,5 s (30 sự kiện); lệnh → ACK p50 43 ms, p95 60 ms; 0 lần hết hạn trong 10 lệnh. Offline: xem bên dưới | Đo 30 sự kiện qua tunnel (≤ 3 s), rút nguồn ESP32 thật (SPEC 9, bước 4) |
| LAN không Internet | DK, HG, PW: `pwa.spec.ts` "trình duyệt mới, mọi host ngoài localhost bị chặn", `control.spec.ts`, `schedules.spec.ts` "chạy khi đã đóng tab"; luồng nghiệm thu dùng đèn có ACK và lệnh gõ | Xanh | Điện thoại thật, ngắt WAN, câu tiếng Việt qua micro, chữ, Qwen, TTS (bước 2) |
| Tunnel và PWA | PW: `pwa.spec.ts` (SW chỉ cache vỏ, không bao giờ `/api/*`; vỏ ngoại tuyến; origin riêng), backend `pwa.e2e.ts` (origin LAN và tunnel qua proxy giả) | Xanh | Mạng di động, tunnel cố định, cài và mở từ icon, ngắt tunnel mà LAN vẫn chạy (bước 3) |

### Luồng nghiệm thu (`frontend/e2e/acceptance/flow.spec.ts`)

Một test cho mỗi kích thước, chạy theo thứ tự sau:

1. Khách: thấy view công khai, cả hai trạng thái kết nối.
2. Đăng nhập.
3. Bật đèn, chờ "Đang gửi" rồi "Đã xác nhận" (ESP32 giả lập trả ACK).
4. Gõ một câu ở màn Phòng, theo liên kết "Xem lượt này trong Hội thoại", thấy đúng lượt được chọn.
5. Môi trường: chọn 24 giờ, thấy biểu đồ nhiệt độ, tải CSV (có BOM UTF-8, đúng dòng tiêu đề).
6. Lịch:
   - đặt hẹn đếm ngược 3 phút rồi hủy;
   - lưu lịch đèn 23:58 rồi xóa.
7. Đăng xuất; tải lại trang vẫn là khách.

Ở mỗi màn, test kiểm:

- trang không cuộn ngang;
- đích chạm ≥ 44 px (điện thoại);
- `lang="vi"`, đúng chuỗi tiếng Việt mong đợi, không có ký tự hỏng (U+FFFD hoặc chuỗi kiểu "Ã©").

Bàn phím được giả lập trên điện thoại:

- thu viewport còn 55% chiều cao khi ô nhập có focus (ô mật khẩu, ô lệnh, ô giờ hẹn);
- nút đi kèm phải nằm trong màn hình;
- `elementFromPoint` ở tâm nút phải là chính nút đó, tức là không bị thanh tab hay phần tử khác che.

Ảnh chụp: `frontend/e2e-screenshots/<cỡ>-nghiem-thu-1..6-*.png` (thư mục bị gitignore, tạo lại khi chạy).

### Chế độ đo độ trễ (`/app/?do-tre=1`)

- **Backend:** mỗi mẫu cảm biến đã mang `sensor.receivedAt` (lúc gateway nhận). G1 thêm `ledAckAt`, lúc `DeviceControlService.setLed` nhận ACK của board. Trường này chỉ có trong view của chủ, không có trong view khách.
- **Trang:**
  - Mỗi giá trị mới được tính từ lúc backend ghi nhận tới lúc trình duyệt vẽ xong (hai `requestAnimationFrame`).
  - Giá trị đầu tiên bị bỏ qua.
  - Sau 30 sự kiện, trang hiện p50, p95 và "Đạt" hoặc "Chưa đạt" (so với 1,5 s).
  - Nút "Đo 10 lệnh đèn" bấm luân phiên bật/tắt, đo lệnh → ACK và đếm số lần hết hạn ACK.
- **Đồng hồ:** cần trình duyệt và máy chủ cùng đồng hồ. Trên localhost là cùng máy. Qua tunnel, chủ dùng điện thoại đã đồng bộ giờ mạng.
- **Kết quả giả lập (390):**
  - 30 sự kiện, gồm 29 mẫu và 1 ACK: p50 vài trăm ms, p95 513 ms.
  - Trang chỉ nhận live theo nhịp đẩy 500 ms, nên độ trễ mẫu chủ yếu là chờ tới lần đẩy kế.
  - ACK đèn về rất nhanh (43 ms), nên phần lớn ACK rơi vào cùng một lần đẩy và chỉ được đếm một lần.
- **Chu kỳ lấy mẫu:** firmware gửi khoảng 2 s một mẫu. Chu kỳ này không tính vào độ trễ hiển thị; giả lập gửi 650 ms một mẫu để đủ 30 sự kiện nhanh.

### Phát hiện offline (`frontend/e2e/acceptance/offline.spec.ts`)

- **Cách đo:**
  - ESP32 giả lập ngừng trả heartbeat (`sim.freeze`).
  - Phía backend: test hỏi view công khai mỗi 50 ms, ghi lúc backend kết luận offline.
  - Phía trang: ghi lúc huy hiệu ESP32 chuyển "offline", đọc trong trang ở mỗi khung hình.
- **Thời gian gateway phát hiện:** heartbeat 15 s. Board trên LAN được phép mất 1 chu kỳ, tức 15–30 s. Peer `127.0.0.1` (đường tunnel, và giả lập trên cùng máy) được phép mất `TUNNEL_HEARTBEAT_MISSES` = 3 chu kỳ, tức 45–60 s.
- **Kết quả:** xanh ở 390 trong `npm run check` (test 57,5 s, gồm thời gian gateway chờ heartbeat): UI hiện offline ≤ 1,5 s sau khi backend kết luận. Số đo cụ thể (giây phát hiện, ms tới UI) nằm trong annotation `offline` của test; lần chạy ghi số bị hoãn vì máy thiếu bộ nhớ, chạy lại: `npx playwright test e2e/acceptance/offline.spec.ts --project=390 --reporter=json`.

## Chế độ phục vụ mặc định

`WEB_APP_ROOT` mặc định là `app`: `/`, `/dashboard`, `/mobile` chuyển sang `/app/`. Muốn quay lui về hai trang cũ thì đặt `WEB_APP_ROOT=legacy` rồi khởi động lại backend. Hai file HTML cũ vẫn ở trong repo. Bằng chứng:

- `test/web/app-shell.test.ts`: không đặt biến hoặc để rỗng là `app`, `legacy` là `legacy`.
- `test/e2e/backend.e2e.ts`: chạy theo thứ tự mặc định `app` → `legacy` (`/dashboard` 200) → `app` (`/mobile` 302 sang `/app/`, đăng nhập vẫn chạy).

## Lỗi nhỏ G1 đã sửa (mỗi lỗi < 20 dòng)

1. **Điện thoại, tab "Lịch sử":** tab có hai màn (Hội thoại, Môi trường) nhưng menu không có đường vào Môi trường. Sửa: thêm thanh mục con `.subnav` (`src/app/Layout.tsx`, `base.css`); trên PC thanh này ẩn.
2. **Điện thoại, khi bàn phím mở:** thanh tab cố định che nút của form (ở 360 px, nút Đăng nhập bị che). Sửa: ẩn thanh tab khi có ô nhập đang focus, và đặt `scroll-padding-bottom` bằng chiều cao thanh tab.

## Chưa xong / lệch PLAN

- **`npm run check` (390): XANH**. Gồm lint, typecheck, unit backend, unit frontend (130), build, check:public, e2e backend, e2e frontend (46). Có cả ba test `e2e/acceptance/` (luồng nghiệm thu, đo độ trễ, phát hiện offline).
- **Nghiệm thu ở 3 kích thước:** `flow.spec.ts` xanh ở 360, 390, 1440 (chạy trước khi rebase lên d82011d). Đo độ trễ và phát hiện offline chỉ chạy ở 390, vì số đo không phụ thuộc kích thước màn hình.
- **Đỏ khi chạy `check:full` (3 kích thước):** `conversations.spec.ts` "10 lượt, khởi động lại backend…" (gói HT) đỏ ở 390 và 1440, xanh ở 360. Sau khi khởi động lại, danh sách hội thoại rỗng.
  - Tái hiện được: `--project=360 --project=390 e2e/conversations.spec.ts e2e/environment.spec.ts`.
  - Nghi ngờ, CHƯA xác nhận:
    - e2e-server khởi động lại bằng `child.kill()`; trên Windows lệnh này dừng ngay, không tắt êm.
    - sql.js `autoSave` ghi đè cả file mỗi lần có thay đổi. Nếu bị dừng giữa lúc ghi, file SQLite có thể rỗng hoặc dở.
    - Backend khi đó tạo DB mới và chủ được tạo lại từ biến môi trường, nên đăng nhập vẫn được nhưng mất lượt hội thoại. DB càng lớn (sau fixture môi trường) thì lần ghi càng lâu, càng dễ trúng.
  - Nếu đúng thì backend thật cũng có thể mất DB khi bị dừng đột ngột. Sửa đúng là ghi ra file tạm rồi đổi tên, qua `autoSaveCallback` trong `backend/src/auth/auth.service.ts`. G1 không được đụng file này, nên báo điều phối.
  - Bước xác nhận: chạy lại cách tái hiện với log backend; nếu lúc khởi động lại có dòng `[DB] Applied migrations` thì đúng là DB đã bị xóa trắng.
- **Lệch PLAN:**
  - Đo độ trễ và offline chỉ chạy ở 390, không chạy ở 3 kích thước.
  - Đo độ trễ dùng ESP32 giả lập gửi mẫu 650 ms một lần, thay cho chu kỳ 2 s của firmware.
  - `ledAckAt` nằm trong view của chủ, đẩy theo nhịp live 500 ms, không phải một sự kiện live riêng.
