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

## Web Push (thông báo trên điện thoại)

- **Bật:** đăng nhập → Thêm → **Thông báo** → **Bật thông báo**, cho phép khi trình duyệt hỏi. Mỗi điện thoại (mỗi trình duyệt, mỗi origin) bật riêng. Cần HTTPS tin cậy (`/trust`) hoặc localhost.
- **iPhone/iPad (iOS/iPadOS 16.4+):** Safari không nhận Push trong tab thường. Mở trang bằng Safari → Chia sẻ → **Thêm vào MH chính** → mở ứng dụng từ biểu tượng → đăng nhập → Thêm → Thông báo → Bật thông báo.
- **Bị chặn hoặc không hỗ trợ:** màn Thông báo nói rõ lý do và cách mở lại quyền; mọi cảnh báo vẫn nằm trong **hộp cảnh báo** của app (màn Cảnh báo).
- **Nội dung:** màn hình khóa chỉ hiện "Có cảnh báo phòng" (không có số đo, tên thiết bị); bấm vào mở màn Cảnh báo. Mỗi cảnh báo mới gửi một lần; hộp cảnh báo trong app luôn được ghi trước, Push chạy nền nên dịch vụ push chậm/lỗi không làm trễ hộp cảnh báo.
- **Khóa VAPID:** tạo một lần lúc cần lần đầu, lưu ở `data/push-vapid.json` cạnh `aiot.sqlite` (quyền 600, không bao giờ vào repo). API chỉ trả khóa công khai. Xóa tệp này thì mọi điện thoại phải bật lại. Đổi `VAPID_SUBJECT` (mailto: hoặc https:, không phải localhost) trong `.env` nếu dịch vụ của Apple từ chối; mặc định là một địa chỉ mailto giả.
- **An toàn:** backend chỉ gửi tới HTTPS cổng 443 của FCM, Mozilla, Windows (WNS) và Apple; phân giải DNS rồi từ chối nếu có địa chỉ nội bộ/loopback/link-local, kết nối đúng địa chỉ đã kiểm, không theo chuyển hướng. Dịch vụ push giả trên localhost chỉ được nhận khi `AIOT_E2E=1`. API không trả danh sách endpoint hay khóa của đăng ký; mỗi tài khoản chỉ xem/xóa đăng ký của mình. Log vận hành ghi số lượng và mã HTTP, không ghi endpoint.
- **Dọn dẹp:** dịch vụ push trả 404/410 (điện thoại đã hủy) thì đăng ký bị xóa; lỗi khác giữ lại, đánh dấu "lỗi lần trước" và thử lại ở cảnh báo sau. **Đăng xuất** gỡ đăng ký do lần đăng nhập đó tạo (và hủy đăng ký trong trình duyệt nếu màn Thông báo đang mở). Mỗi tài khoản giữ tối đa 10 điện thoại; bật thêm thì đăng ký cũ nhất bị bỏ.
- **Kiểm thử:** `backend/test/web/push.test.ts` (bộ kiểm endpoint, không theo chuyển hướng, mã hóa RFC 8291, dọn 410, quyền), `frontend/e2e/push.spec.ts` (dịch vụ push giả `backend/test/support/stubs/push-service.ts`, sự kiện push qua DevTools). Điện thoại thật nhận Push khi app ở nền cần kiểm tay khi có WAN (SPEC 8, Mức 2).
