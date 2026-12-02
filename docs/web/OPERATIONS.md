# OPERATIONS.md: vận hành web app

Các mục khác (khởi động, sao lưu, nhật ký) do gói sau bổ sung. Phần dưới đây của gói HP (PWA, LAN, tunnel). Cổng theo README: HTTP 3100, HTTPS 3443, MQTT 1883.

## Chuyển URL và quay lui (`WEB_APP_ROOT`)

- `WEB_APP_ROOT=app` (mặc định từ G1, kể cả khi không đặt biến): `/`, `/dashboard`, `/mobile` chuyển 302 tới `/app/`.
- `WEB_APP_ROOT=legacy` (quay lui): `/dashboard`, `/mobile` là hai trang HTML cũ (vẫn nằm trong repo); ứng dụng mới vẫn mở được ở `/app/`. `/sw.js`, `/manifest.webmanifest`, `/icons/*`, `/trust`, `/ca.crt` và mọi alias API giữ nguyên địa chỉ.
- Đổi cờ trong môi trường chạy backend rồi **khởi động lại một lần**. Giá trị khác hai giá trị trên làm backend dừng ngay khi khởi động (không chạy nhầm chế độ).
- Trước khi bật `app`: `npm run build` trong `frontend/` (đầu ra `backend/public/app/`). Chưa build thì `/app/` trả 503.
- Quay lui: đặt lại `legacy`, khởi động lại. `/sw.js` khi đó là service worker cũ; lần mở trang kế tiếp trình duyệt nhận nó và xóa cache của bản app. Có test: `backend/test/e2e/backend.e2e.ts` (không đặt cờ = app → legacy → app), `backend/test/e2e/pwa.e2e.ts`, `backend/test/web/app-shell.test.ts`.

## Service worker và cập nhật

- Với `app`, `/sw.js` mang mã bản build (băm `public/app/index.html`), tên cache `aiot-app-<mã>`. Cache chỉ chứa vỏ (`/app/`, tài sản băm `/app/assets/*`), manifest và icon. **Không bao giờ** cache `/api/*` (gồm cảnh báo, hội thoại, CSV, phiên, lệnh), tệp `.csv`, `/sw.js`; chỉ xét yêu cầu GET.
- Điều hướng trong `/app/` đi mạng trước, mất mạng thì trả vỏ đã cache. `/`, `/dashboard`, `/mobile` khi mất mạng chuyển về `/app/` (biểu tượng đã cài mở `start_url: /dashboard`).
- Bản build mới: trình duyệt thấy `/sw.js` đổi (khi mở trang, khi quay lại tab, mỗi 30 phút), cài bản mới ở trạng thái chờ và trang hiện dải **"Có bản mới" · Tải lại**. Chỉ khi người dùng bấm, bản mới mới thay bản cũ và trang tải lại một lần.
- Manifest giữ `id` và `start_url` `/dashboard`, `scope` `/`, icon 192/512/maskable; ứng dụng mới tự thêm thẻ manifest và `apple-touch-icon`.

## Ngoại tuyến

- Đã mở app ít nhất một lần (service worker đã cài) mà không tới được backend: vỏ vẫn mở, thanh trạng thái hiện "Mất kết nối máy chủ", dữ liệu cuối (nếu trang còn giữ trong bộ nhớ) kèm thời điểm; điều khiển khóa kèm lý do.
- Lệnh bấm lúc mất kết nối hiện **"Chưa gửi"** và không được gửi; có mạng lại cũng **không tự phát lại**, người dùng bấm lại. Lệnh đã gửi mà mất phản hồi hiện "Chưa xác nhận" và tra lại trạng thái.
- Lịch đèn và hẹn giờ đã lưu vẫn do backend chạy khi laptop còn bật, kể cả khi mọi tab đã đóng.
- Ứng dụng không tải gì từ host ngoài (font hệ thống, không CDN); test e2e chặn mọi host khác localhost và đếm 0 yêu cầu ra ngoài.

## LAN không Internet

- Điện thoại cùng Wi-Fi/hotspot: `https://aiot.local:3443/` (hoặc IP LAN trong chứng chỉ). Lần đầu cài và tin CA theo hướng dẫn `/trust`; HTTP từ máy khác tự chuyển sang HTTPS (cookie phiên là `Secure`).
- Cài PWA từ origin này (menu trình duyệt → Thêm vào Màn hình chính). Trước buổi demo mở app một lần khi có mạng để service worker cache vỏ.

## Tunnel và origin riêng

- Named tunnel cố định (`scripts/setup-named-tunnel.ps1`) trỏ về `http://localhost:3100`; cloudflared gửi `X-Forwarded-Proto: https` và Host công khai. Quick tunnel đổi URL mỗi lần nên chỉ để thử, không dùng để cài PWA lâu dài.
- Origin LAN (`https://aiot.local:3443`) và origin tunnel (`https://<tên-miền>`) **tách biệt**: cookie phiên không có `Domain` (chỉ đúng host đó), Origin của host này gọi sang host kia bị 403, đăng xuất ở một origin không ảnh hưởng phiên của origin kia. Mỗi origin có service worker, cache và bản cài PWA riêng; phải đăng nhập riêng ở từng nơi. Test: `backend/test/e2e/pwa.e2e.ts` (proxy giả hai host có `X-Forwarded-Proto: https`) và `frontend/e2e/pwa.spec.ts` (hai host `localhost` / `127.0.0.1`).
- Ngắt tunnel không ảnh hưởng LAN: backend và origin LAN vẫn chạy.
