# Khởi động thủ công hệ thống AIoT Smart Room

Cài đặt máy mới: xem [README.md](README.md), mục 1. Hệ thống gồm 3 phần chạy trên laptop và 1 thiết bị ESP32:

| Thành phần | Vai trò | Cổng |
| --- | --- | --- |
| Ollama + `qwen2.5:3b` | Hiểu câu nói, phân loại ý định | 11434 (chỉ máy này) |
| Backend NestJS | WebSocket cho ESP32, dashboard, MQTT, HTTPS cho điện thoại, mDNS `aiot.local` | 3100, 3443, 1883, UDP 5353 |
| Voice bridge (Python, backend tự bật) | PhoWhisper nhận dạng giọng nói, Edge TTS / giọng Windows "An" đọc câu trả lời | 8010 (chỉ máy này) |
| ESP32-S3 | Micro, loa, OLED, LED, DHT22 | kết nối tới `ws://<IP laptop>:3100/aiot` |

## Cách 0 – Bấm đúp file (khuyên dùng)

Bấm đúp `Khoi-dong-AIoT.bat` trong `E:\AIoT\Code`. Đầu tiên nó tự build web app (`frontend` → `backend\public\app`) và backend (`backend\src` → `backend\dist`) nếu chưa có bản build hoặc mã nguồn mới hơn (sau `git pull`); máy mới clone chưa có `node_modules` thì tự chạy `npm ci` (thư viện đã cài thì không đụng; `package-lock.json` mới hơn thì chỉ nhắc chạy `npm install`); build lỗi thì in cảnh báo và vẫn chạy bản build cũ. Sau đó cửa sổ tự bật Ollama, backend (3100) và đường hầm Internet, tự chạy lại khi lỗi, và in địa chỉ dashboard khi sẵn sàng. Giữ cửa sổ mở trong lúc dùng. Tắt: đóng cửa sổ, `Ctrl+C`, hoặc bấm đúp `Tat-AIoT.bat`. Hệ thống không tự chạy khi bật máy.

## Cập nhật lên bản web app mới (sau mỗi lần lấy code mới)

`Khoi-dong-AIoT.bat` tự làm bước 3 và 4 dưới đây khi cần (Cách 0). Việc **phải làm tay** là bước 1 và 2: tắt hệ thống và sao lưu dữ liệu trước lần chạy đầu bản mới. Muốn build tay (hoặc khi build tự động báo lỗi):

```powershell
# 1. Tắt hệ thống: bấm đúp Tat-AIoT.bat (hoặc đóng cửa sổ Khoi-dong-AIoT.bat)
# 2. Sao lưu dữ liệu (backend phải đang tắt)
cd E:\AIoT\Code
Copy-Item backend\data\aiot.sqlite backend\data\aiot.sqlite.truoc-web-app
# 3. Cài thư viện mới cho cả hai phía
cd E:\AIoT\Code\backend;  npm.cmd install
cd E:\AIoT\Code\frontend; npm.cmd install
# 4. Build frontend (vào backend\public\app) rồi backend (vào backend\dist)
cd E:\AIoT\Code;           npm.cmd run build
```

Sau đó bấm đúp `Khoi-dong-AIoT.bat` (dòng `[build] ... đã mới, không cần build.` nghĩa là bản build đã khớp mã nguồn). Lần đầu chạy bản mới, log backend có `[DB] Backup before upgrade: ...aiot.sqlite.bak-<giờ>` (backend tự sao lưu thêm một bản trước khi nâng cấp database) và `WEB_APP_ROOT=app`. Mở `http://localhost:3100/` sẽ vào app mới ở `/app/`; thấy lỗi 503 ở `/app/` là chưa có bản build web app (xem cảnh báo `[build]` trong cửa sổ, hoặc chạy bước 4).

Quay lui về dashboard cũ: thêm `WEB_APP_ROOT=legacy` vào `backend\.env` rồi khởi động lại; bỏ dòng đó (hoặc đặt `app`) để trở lại. Chi tiết vận hành (LAN không Internet, tunnel, PWA, Push, các trạng thái "Chưa gửi"/"Chưa xác nhận"): `docs/web/OPERATIONS.md`.

## Xem thử web app không cần mạch (`npm run demo`)

Ở thư mục gốc repo (đã `npm install` trong `backend` và `frontend`): `npm run demo`. Lệnh này chạy backend với ESP32 giả lập, Ollama và voice bridge giả, dữ liệu mẫu riêng ở `backend\.demo` (không đụng `backend\data`, `backend\.env`), cổng 3200/3543 (khác 3100/3443/1883 của hệ thống thật nên chạy cùng lúc được). Mở `https://localhost:3543/app/` hoặc `http://localhost:3200/app/`, đăng nhập **`demo` / `demo1234`** (chỉ dành cho demo, không dùng cho máy thật). Tắt: `Ctrl+C`. Làm lại dữ liệu mẫu: `npm run demo -- --reset`. Chi tiết: README, mục "Web app".

## Cách 1 – Một lệnh (chỉ backend, không có đường hầm)

Mở PowerShell tại `E:\AIoT\Code`:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\start-local-xiaozhi.ps1"
```

Script kiểm tra cấu hình, tự bật Ollama nếu chưa chạy, rồi chạy backend. Chỉ kiểm tra mà không chạy: thêm `-CheckOnly`. Dừng: `Ctrl+C`.

## Cách 2 – Từng bước

**Bước 1. Bật Ollama** (bỏ qua nếu biểu tượng Ollama đã có ở khay hệ thống):

```powershell
ollama serve
```

Kiểm tra: `curl http://127.0.0.1:11434/api/tags` phải liệt kê `qwen2.5:3b`. Chưa có model thì chạy `ollama pull qwen2.5:3b`.

**Bước 2. Chạy backend** (cửa sổ PowerShell khác):

```powershell
cd E:\AIoT\Code\backend
npm.cmd run build      # chỉ cần sau khi sửa code (bản web app: build cả frontend, xem mục "Cập nhật lên bản web app mới"; Khoi-dong-AIoT.bat tự làm)
npm.cmd start
```

Khi sẵn sàng sẽ thấy lần lượt (mất khoảng 5–90 giây tuỳ máy đã nạp model chưa):

```
Local Whisper model ../models/phowhisper-base-ct2 ready.   (đường dẫn theo LOCAL_WHISPER_MODEL)
Local voice bridge ready at http://127.0.0.1:8010
Local LLM ready; kept loaded for the demo.
[AIoT] Server is listening at http://0.0.0.0:3100
```

**Bước 3. Bật ESP32**: cấp nguồn 5 V. ESP32 tự kết nối Wi‑Fi và backend; log backend hiện
`Device hello accepted: <MAC>` và OLED hiện `Listen`. Lúc này có thể nói.

**Bước 4. Kiểm tra**

- `http://localhost:3100/health` → `{"status":"ok",...}`
- `http://localhost:3100/` → chuyển tới app mới `/app/` (với `WEB_APP_ROOT=legacy`: `/dashboard` là trang cũ); chưa đăng nhập vẫn thấy ESP32 online, nhiệt độ/độ ẩm, trạng thái đèn; đăng nhập để bật/tắt LED và chat AI (lần đầu: tạo **tài khoản đầu tiên**, chỉ làm được trên máy này; sau đó tài khoản nào cũng tạo thêm được tài khoản)
- Điện thoại cùng mạng: `https://aiot.local:3443/` (cài CA qua `http://<IP laptop>:3100/trust` trước)

## Dừng hệ thống

`Ctrl+C` trong cửa sổ backend (voice bridge tự tắt theo). Nếu cửa sổ đã đóng mà cổng vẫn bận:

```powershell
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*dist/src/main.js*' -or $_.CommandLine -like '*local-voice-bridge.py*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

## Lỗi thường gặp

| Hiện tượng | Cách xử lý |
| --- | --- |
| `Port 3100 is already in use` | Backend cũ còn chạy: dùng lệnh dừng ở trên rồi chạy lại. |
| `[Canh bao] Khong build duoc web app` | Build tự động lỗi, hệ thống chạy bản build cũ. Đọc lỗi `[build]` ngay phía trên (thường do thiếu thư viện mới: `npm install` trong `backend` và `frontend`), rồi chạy tay các lệnh ở mục "Cập nhật lên bản web app mới". |
| `[demo] Cổng 3200 đang bận` | Một demo khác đang chạy: tắt nó (`Ctrl+C` ở cửa sổ đó) hoặc `npm run demo -- --port 3201 --https-port 3544`. |
| `A local voice bridge is already running` | Bridge cũ còn ở cổng 8010: dùng lệnh dừng ở trên. |
| `Whisper model directory is incomplete` | Chưa tạo model PhoWhisper: chạy `py -3.12 scripts\setup-phowhisper.py` (xem README, bước 6) và kiểm tra `LOCAL_WHISPER_MODEL` trong `backend/.env`; tạm thời có thể đặt `LOCAL_WHISPER_MODEL=small`. |
| ESP32 không kết nối | Cho ESP32 vào Wi-Fi **2.4 GHz** của router qua trang cài đặt `AIoT_Smart_Room` (bật sau 60 s không vào được máy chủ; trang hiện lý do: sai mật khẩu, không thấy mạng…); ngoài hotspot của laptop, ESP32 tự kết nối `wss://aiot.eduscore.id.vn` nên không cần IP laptop hay tường lửa. Nếu vẫn dùng Mobile Hotspot: `WS_HOST` là `192.168.137.1`, chạy `scripts\fix-hotspot-firewall.ps1` (Admin), và tránh để laptop vào Wi-Fi 5 GHz cùng lúc (một card Wi-Fi nhảy băng tần làm ESP32 rớt kết nối). |
| `WebSocket rejected ... wrong device token` | Token ESP32 gửi khác `DEVICE_TOKEN` trong `backend/.env`. Token nhập ở trang cấu hình Wi‑Fi `AIoT_Smart_Room` được lưu trên ESP32 và **ưu tiên hơn** `WS_TOKEN` trong `include/config.h`: vào lại trang đó nhập đúng token, hoặc đặt `DEVICE_TOKEN` bằng token đã lưu trên thiết bị. |
| ESP32 ngắt kết nối khi loa phát | Thường do nguồn yếu: dùng củ sạc 5 V ≥ 2 A. |
| Giọng đọc chậm | Edge TTS đang lỗi; hệ thống chờ tối đa 3 giây rồi dùng giọng offline "An" trong 5 phút. Chỉnh bằng `EDGE_TTS_BUDGET_S` / `EDGE_TTS_COOLDOWN_S` trong `backend/.env`. |
| ESP32 tự khởi động lại khi đang nói | Log `Device ... rebooted`: nguồn yếu; tạm giảm `SPEAKER_VOLUME` (mặc định 0.5) xuống 0.3. |
| AI trả lời "đang suy nghĩ hơi chậm" | Ollama chưa chạy hoặc quá tải: kiểm tra Bước 1. |
