# OPERATIONS.md: vận hành web app

Tài liệu để tra khi chạy hệ thống. Cổng mặc định: HTTP 3100 (laptop, ESP32, `/trust`), HTTPS 3443 (điện thoại, máy khác), MQTT 1883. Đường dẫn ví dụ dùng thư mục code trên máy demo `E:\AIoT\Code`.

Mục lục: 1. Khởi động bản mới · 1b. Demo không cần mạch · 2. Sao lưu dữ liệu · 3. Chạy LAN không Internet · 4. Tunnel · 5. Cài PWA · 6. Bật Push · 7. Đọc trạng thái trên app · 8. Quay lui về HTML cũ · 9. Service worker và ngoại tuyến · 10. Nhật ký và bảo mật.

## 1. Khởi động bản mới

`Khoi-dong-AIoT.bat` gọi `scripts\aiot-supervisor.ps1`, chạy `node dist/src/main.js` trong `backend` (bản backend đã build sẵn), cộng Ollama và tunnel. Trước đó nó chạy `scripts\build-if-stale.mjs --install --backend`: build frontend vào `backend\public\app` và backend vào `backend\dist` khi chưa có bản build hoặc mã nguồn mới hơn; máy chưa có `node_modules` (mới clone) thì `npm ci` trước; thư viện đã cài thì không đụng (lock mới hơn chỉ in nhắc `npm install`). Build lỗi: in `[Canh bao] Khong build duoc web app` và chạy bản build cũ. Các bước khi lấy code mới (từng lệnh ở `KHOI-DONG-THU-CONG.md`, mục "Cập nhật lên bản web app mới"):

1. Tắt hệ thống đang chạy (`Tat-AIoT.bat`).
2. **Sao lưu `backend\data\aiot.sqlite`** (mục 2).
3. Có thư viện mới (thấy nhắc `package-lock.json ... mới hơn`): `npm install` trong `backend` và trong `frontend`.
4. Build: `Khoi-dong-AIoT.bat` tự làm; build tay khi cần: ở thư mục gốc `npm run build` (build `frontend` vào `backend\public\app`, rồi build `backend` vào `backend\dist`).
5. Bấm đúp `Khoi-dong-AIoT.bat` như thường lệ. Log backend có dòng `Server is listening ... (WEB_APP_ROOT=app)`; lần đầu chạy bản mới có thêm `[DB] Backup before upgrade: ...` và `[DB] Applied migrations: ...`.
6. Mở `http://localhost:3100/` → tự chuyển tới `/app/`.

Chưa build frontend thì `/app/` trả 503 (backend vẫn chạy, các trang cũ vẫn mở được khi quay lui, mục 8).

## 1b. Demo không cần mạch (`npm run demo`)

- Ở thư mục gốc: `npm run demo` (`scripts/demo.mjs`). Backend thật chạy từ mã nguồn (tsx) với ESP32 giả lập (`backend/test/support/esp32-sim.ts`: cảm biến mỗi 2 giây, ACK đèn, phát nhạc), Ollama giả và voice bridge giả (`backend/test/support/stubs`); không cần mạch, Ollama, Python/PhoWhisper. Tự build frontend khi cũ.
- Cổng cố định HTTP 3200, HTTPS 3543 (`--port`, `--https-port` để đổi); MQTT, mDNS, gợi ý LAN tắt. Cổng bận: báo lỗi rõ và dừng. Nghe ở `0.0.0.0` (máy khác cùng mạng mở được; `--host 127.0.0.1` để chỉ máy này).
- Dữ liệu riêng ở `backend/.demo/` (`data/aiot.sqlite`, `data/tls`, `.cache`, nhạc mẫu, `backend.log`), không đọc `backend/.env` hay `backend/data/`. Lần đầu (database trống) backend ghi dữ liệu mẫu: 7 ngày cảm biến có khoảng trống, 15 lượt hội thoại, 2 lịch đèn, 1 luật, cảnh báo đã đóng; mỗi lần chạy thêm 2 hẹn giờ nếu không còn hẹn nào. Phòng giả ẩm (~87 %) nên sau 15 giây có một cảnh báo "Độ ẩm cao" đang mở thật.
- Tài khoản `demo` / `demo1234`: chỉ có trong database demo, không bao giờ dùng cho máy thật. Giao diện có dải "Chế độ demo: thiết bị giả lập" (`GET /api/public/mode` → `{ demo }`).
- Chế độ demo chỉ bật khi có cả `AIOT_DEMO=1` **và** database nằm trong thư mục tên `.demo` (`backend/src/web/demo/demo-mode.ts`): lỡ đặt `AIOT_DEMO=1` trong `.env` thật cũng không ghi dữ liệu mẫu hay hiện dải demo.
- `Ctrl+C`: backend tắt êm (lưu database kiểu nguyên tử, mục 2) rồi mới thoát; chạy lại giữ dữ liệu; `--reset` xóa `data`, `.cache` của demo để làm lại.
- Test: `frontend/e2e/demo.spec.ts` (khởi động demo ở cổng ngẫu nhiên và thư mục tạm, đăng nhập `demo`, thấy dữ liệu mẫu ở các màn và dải demo), `backend/test/web/demo.test.ts`.

## 2. Sao lưu dữ liệu

- Dữ liệu web app (tài khoản, phiên, hội thoại, lịch, cảnh báo, luật, cài đặt trợ lý, Push) nằm trong **một file** `backend\data\aiot.sqlite`. Cùng thư mục còn `alert-settings.json`, chứng chỉ `tls\` và khóa riêng của máy: **không** đưa thư mục `data` vào git hay gửi cho ai.
- **Trước lần chạy đầu của bản mới:** tắt backend rồi chép tay `aiot.sqlite` sang chỗ khác (ví dụ `aiot.sqlite.truoc-web-app`). Ngoài ra, lần đầu backend thấy database cần nâng cấp, nó **tự sao** thành `aiot.sqlite.bak-<giờ UTC>` (ví dụ `aiot.sqlite.bak-20261203T013000Z`) rồi mới chạy migration. Database mới tinh không cần bản sao.
- **Khôi phục:** tắt backend, đổi tên file hỏng, chép bản sao về tên `aiot.sqlite`, khởi động lại. Bản sao trước nâng cấp chỉ chạy được với code cũ (bản mới sẽ nâng cấp lại nó, kèm một bản `.bak-` mới).
- **Lỗi cũ đã sửa:** trước đây mỗi lần lưu, database bị xóa trắng rồi mới ghi lại; tắt máy, `Ctrl+C` hay backend sập đúng lúc đó làm mất trắng tài khoản và lịch sử. Bản mới ghi ra file tạm, đẩy xuống đĩa rồi mới thay file cũ (`backend/src/web/db/atomic-save.ts`), nên file luôn là bản cũ hoặc bản mới, không bao giờ nửa vời. Vẫn nên sao lưu định kỳ.

## 3. Chạy LAN không Internet

**Chuẩn bị khi còn Internet (một lần):**
- Ollama đã có `qwen2.5:3b` (`ollama list`), PhoWhisper đã tạo trong `models\` (README bước 6).
- Giọng Windows "Microsoft An" đã cài (README bước 3). Không có Internet thì Edge TTS lỗi; hệ thống tự dùng giọng An.
- Nhạc là file cục bộ trong `backend\music` (README mục 5). Không phát được bài từ Internet.
- Điện thoại đã cài và tin CA: điện thoại vào cùng Wi-Fi, mở `http://<IP laptop>:3100/trust`, tải `aiot-smart-room-ca.crt`, làm theo trang (Android: Cài đặt chứng chỉ → Chứng chỉ CA; iPhone: cài hồ sơ rồi bật Cài đặt tin cậy chứng nhận). CA không đổi khi IP laptop đổi nên không phải cài lại.
- Mở app trên điện thoại một lần để trình duyệt lưu vỏ app (mở nhanh khi mạng chập chờn).

**Khi dùng:** điện thoại và ESP32 cùng Wi-Fi/hotspot với laptop. Mở `https://aiot.local:3443/` (không phân giải được `aiot.local` thì dùng `https://<IP laptop>:3443/`). App không tải gì từ Internet (không CDN, font hệ thống); đăng nhập, live, đèn, nhạc, lệnh gõ, lịch, cảnh báo trong app, luật đều chạy trong LAN. Push cần Internet (dịch vụ push của Google/Apple) nên không có khi mất WAN; hộp Cảnh báo trong app vẫn có.

## 4. Tunnel cố định và tunnel tạm

- **Tunnel cố định** (named tunnel, tạo bằng `scripts\setup-named-tunnel.ps1`): tên miền không đổi, ví dụ `https://aiot.<tên-miền>`. `Khoi-dong-AIoT.bat` tự chạy nó khi đã có cấu hình. Dùng địa chỉ này để **cài PWA và bật Push**: biểu tượng PWA, service worker, cookie phiên và đăng ký Push đều gắn với đúng tên miền; tên đổi là phải cài lại, đăng nhập lại, bật Push lại.
- **Tunnel tạm** (quick tunnel `*.trycloudflare.com`, khi chưa có cấu hình cố định): URL đổi mỗi lần khởi động (ghi ở `backend\logs\public-url.txt`). Chỉ dùng để thử nhanh, không cài PWA hay bật Push trên đó.
- Origin LAN (`https://aiot.local:3443`) và origin tunnel **tách biệt**: đăng nhập riêng, PWA riêng, đăng xuất ở nơi này không ảnh hưởng nơi kia; một origin gọi API của origin kia bị chặn (403).
- Ngắt tunnel không ảnh hưởng LAN: backend và origin LAN vẫn chạy.
- Kỹ thuật: cloudflared trỏ về `http://localhost:3100`, gửi `X-Forwarded-Proto: https` và Host công khai; backend chỉ tin header chuyển tiếp từ proxy cục bộ. Cookie phiên không có `Domain` nên chỉ đúng host đã đăng nhập. Test: `backend/test/e2e/pwa.e2e.ts`, `frontend/e2e/pwa.spec.ts`.

## 5. Cài PWA

Cài từ địa chỉ HTTPS tin cậy (tunnel cố định, hoặc `https://aiot.local:3443` khi đã cài CA).

- **Android (Chrome):** mở app, menu ⋮ → **Cài đặt ứng dụng** (hoặc Thêm vào Màn hình chính). Mở lại từ biểu tượng.
- **iPhone/iPad (Safari, iOS 16.4+):** nút Chia sẻ → **Thêm vào MH chính** → Thêm. Phải mở từ biểu tượng thì mới bật được Push.
- App đã cài mở thẳng màn Phòng, toàn màn hình. Có bản mới thì app hiện dải **"Có bản mới" · Tải lại**; bấm để cập nhật.

## 6. Bật Push (Web Push, phần của gói PS)

- Cần Internet và địa chỉ **tunnel cố định** (mục 4): đăng ký Push gắn với đúng tên miền. Khi mất WAN, Push không tới nhưng hộp Cảnh báo trong app vẫn có.
- **Bật:** đăng nhập → Thêm → **Thông báo** → **Bật thông báo**, cho phép khi trình duyệt hỏi. Mỗi điện thoại (mỗi trình duyệt, mỗi origin) bật riêng. Cần HTTPS tin cậy (`/trust`) hoặc localhost.
- **iPhone/iPad (iOS/iPadOS 16.4+):** Safari không nhận Push trong tab thường. Mở trang bằng Safari → Chia sẻ → **Thêm vào MH chính** → mở ứng dụng từ biểu tượng → đăng nhập → Thêm → Thông báo → Bật thông báo.
- **Bị chặn hoặc không hỗ trợ:** màn Thông báo nói rõ lý do và cách mở lại quyền; mọi cảnh báo vẫn nằm trong **hộp cảnh báo** của app (màn Cảnh báo).
- **Nội dung:** màn hình khóa chỉ hiện "Có cảnh báo phòng" (không có số đo, tên thiết bị); bấm vào mở màn Cảnh báo. Mỗi cảnh báo mới gửi một lần; hộp cảnh báo trong app luôn được ghi trước, Push chạy nền nên dịch vụ push chậm/lỗi không làm trễ hộp cảnh báo.
- **Khóa VAPID:** tạo một lần lúc cần lần đầu, lưu ở `data/push-vapid.json` cạnh `aiot.sqlite` (quyền 600, không bao giờ vào repo). API chỉ trả khóa công khai. Xóa tệp này thì mọi điện thoại phải bật lại. Đổi `VAPID_SUBJECT` (mailto: hoặc https:, không phải localhost) trong `.env` nếu dịch vụ của Apple từ chối; mặc định là một địa chỉ mailto giả.
- **An toàn:** backend chỉ gửi tới HTTPS cổng 443 của FCM, Mozilla, Windows (WNS) và Apple; phân giải DNS rồi từ chối nếu có địa chỉ nội bộ/loopback/link-local, kết nối đúng địa chỉ đã kiểm, không theo chuyển hướng. Dịch vụ push giả trên localhost chỉ được nhận khi `AIOT_E2E=1`. API không trả danh sách endpoint hay khóa của đăng ký; mỗi tài khoản chỉ xem/xóa đăng ký của mình. Log vận hành ghi số lượng và mã HTTP, không ghi endpoint.
- **Dọn dẹp:** dịch vụ push trả 404/410 (điện thoại đã hủy) thì đăng ký bị xóa; lỗi khác giữ lại, đánh dấu "lỗi lần trước" và thử lại ở cảnh báo sau. **Đăng xuất** gỡ đăng ký do lần đăng nhập đó tạo (và hủy đăng ký trong trình duyệt nếu màn Thông báo đang mở). Mỗi tài khoản giữ tối đa 10 điện thoại; bật thêm thì đăng ký cũ nhất bị bỏ.
- **Kiểm thử:** `backend/test/web/push.test.ts` (bộ kiểm endpoint, không theo chuyển hướng, mã hóa RFC 8291, dọn 410, quyền), `frontend/e2e/push.spec.ts` (dịch vụ push giả `backend/test/support/stubs/push-service.ts`, sự kiện push qua DevTools). Điện thoại thật nhận Push khi app ở nền cần kiểm tay khi có WAN (SPEC 8, Mức 2).

## 7. Đọc trạng thái trên app

| App hiện | Nghĩa là | Làm gì |
|---|---|---|
| **Mất kết nối máy chủ** (thanh trên cùng) | Trình duyệt không tới được backend (laptop tắt, backend dừng, đổi mạng, tunnel ngắt). Số liệu đang thấy là bản cũ, có ghi giờ; nút điều khiển bị khóa kèm lý do. | Kiểm tra laptop và cửa sổ `Khoi-dong-AIoT.bat`; ở ngoài nhà kiểm tra tunnel; trong nhà thử địa chỉ LAN. App tự kết nối lại. |
| **ESP32: Ngoại tuyến** | Backend vẫn chạy nhưng board không còn kết nối (mất nguồn, mất Wi-Fi, ngừng heartbeat). | Kiểm tra nguồn và Wi-Fi của board. Hộp Cảnh báo có một dòng "ESP32 mất kết nối". |
| **Chưa gửi** | Bấm lệnh lúc mất kết nối máy chủ: lệnh **không** được gửi và **không** tự gửi lại khi có mạng. | Chờ hết "Mất kết nối máy chủ" rồi bấm lại. |
| **Chưa xác nhận** | Lệnh đã gửi nhưng ESP32 không xác nhận trong thời hạn (hoặc mất phản hồi giữa chừng). Lệnh **có thể đã chạy**. | Nhìn trạng thái đèn trên app (tự cập nhật) hoặc trên board trước khi bấm lại. Lịch và luật cũng ghi "Chưa xác nhận" và không tự gửi lại. |
| **Đã xác nhận** | ESP32 đã báo làm xong. | Không cần làm gì. |
| **ESP32 đang bận** | Board đang nghe, nói hoặc phát nhạc; lệnh chưa chạy. | Thử lại sau vài giây. |

## 8. Quay lui về HTML cũ (`WEB_APP_ROOT`)

- `WEB_APP_ROOT=app` (mặc định từ G1, kể cả khi không đặt biến): `/`, `/dashboard`, `/mobile` chuyển 302 tới `/app/`.
- **Quay lui:** thêm dòng `WEB_APP_ROOT=legacy` vào `backend\.env`, tắt rồi bật lại hệ thống (`Tat-AIoT.bat`, rồi `Khoi-dong-AIoT.bat`). `/dashboard`, `/mobile` là hai trang HTML cũ; app mới vẫn mở được ở `/app/`. `/sw.js`, `/manifest.webmanifest`, `/icons/*`, `/trust`, `/ca.crt` và mọi alias API giữ nguyên địa chỉ. Trở lại bản mới: đặt `WEB_APP_ROOT=app` (hoặc xóa dòng) rồi khởi động lại.
- Đổi cờ phải khởi động lại một lần. Giá trị khác `app`/`legacy` làm backend dừng ngay khi khởi động (không chạy nhầm chế độ).
- Khi quay lui, `/sw.js` là service worker cũ; lần mở trang kế tiếp trình duyệt nhận nó và xóa cache của bản app. Dữ liệu trong `aiot.sqlite` không đổi.
- Test: `backend/test/e2e/backend.e2e.ts` (không đặt cờ = app → legacy → app), `backend/test/e2e/pwa.e2e.ts`, `backend/test/web/app-shell.test.ts`.

## 9. Service worker và ngoại tuyến

- Với `app`, `/sw.js` mang mã bản build (băm `public/app/index.html`), tên cache `aiot-app-<mã>`. Cache chỉ chứa vỏ (`/app/`, tài sản băm `/app/assets/*`), manifest và icon. **Không bao giờ** cache `/api/*` (gồm cảnh báo, hội thoại, CSV, phiên, lệnh), tệp `.csv`, `/sw.js`; chỉ xét yêu cầu GET.
- Điều hướng trong `/app/` đi mạng trước, mất mạng thì trả vỏ đã cache. `/`, `/dashboard`, `/mobile` khi mất mạng chuyển về `/app/` (biểu tượng đã cài mở `start_url: /dashboard`).
- Bản build mới: trình duyệt thấy `/sw.js` đổi (khi mở trang, khi quay lại tab, mỗi 30 phút), cài bản mới ở trạng thái chờ và trang hiện dải "Có bản mới". Chỉ khi người dùng bấm, bản mới mới thay bản cũ và trang tải lại một lần.
- Manifest giữ `id` và `start_url` `/dashboard`, `scope` `/`, icon 192/512/maskable; ứng dụng mới tự thêm thẻ manifest và `apple-touch-icon`.
- Đã mở app ít nhất một lần mà không tới được backend: vỏ vẫn mở, hiện "Mất kết nối máy chủ" và dữ liệu cuối kèm thời điểm (mục 7).
- Lịch đèn, hẹn giờ và luật đã lưu vẫn do backend chạy khi laptop còn bật, kể cả khi mọi tab đã đóng.

## 10. Nhật ký và bảo mật

- Log backend ở `backend\logs\backend-<thời điểm>.log` (mỗi lần chạy một file). Phần log mới của web app không ghi token, endpoint Push hay nội dung hội thoại; nhật ký thao tác ghi ai, lúc nào, thiết bị nào, kết quả.
- **Lưu ý:** luồng giọng nói cũ vẫn ghi câu nghe được và câu trả lời vào log (dòng `[AI Decision]`, công cụ `scripts\xem-giong-noi.ps1` đọc dòng này). Vì vậy **không gửi file log cho người khác**, không đưa `backend\logs` vào git, tunnel hay bản sao lưu chia sẻ.
- Khách (chưa đăng nhập) chỉ thấy view công khai: tên thiết bị, online, cảm biến, đèn. Mọi điều khiển, hội thoại, CSV, lịch, luật, cài đặt, Push, chỉ số hệ thống cần đăng nhập. Kết quả rà soát: `docs/web/SECURITY-REVIEW.md`.
- Trang tạo tài khoản đầu tiên chỉ chạy trực tiếp trên laptop (`http://localhost:3100`).
- Không gửi ai thư mục `backend\data`, `backend\.env`, `backend\logs`.
