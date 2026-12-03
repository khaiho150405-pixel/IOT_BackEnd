# Checklist cho chủ (phần cứng thật, làm một lần)

Mỗi bước có ô **Gửi lại**: chụp ảnh màn hình hoặc chép đúng dòng đó gửi cho Ronaldo. Bước nào không đạt thì ghi "KHÔNG ĐẠT" kèm ảnh, làm tiếp các bước khác. Tra cứu khi cần: `docs/web/OPERATIONS.md`. Mọi phần còn lại đã có kiểm thử tự động (`docs/web/ACCEPTANCE.md`).

**Không gửi file log** (`backend\logs`) hay thư mục `backend\data`: log có câu nói và câu trả lời của trợ lý. Chỉ chép đúng dòng được yêu cầu.

Ghi chung một lần ở đầu tin nhắn: tên/đời điện thoại, Android hay iOS (phiên bản), trình duyệt (phiên bản), laptop có GPU không.

## 0. Chuẩn bị (một lần)

- [ ] Máy demo có Ollama với `qwen2.5:3b`, PhoWhisper trong `models\`, nhạc trong `backend\music`, giọng Windows "Microsoft An" (README mục 1).
- [ ] **Sao lưu** `backend\data\aiot.sqlite` (tắt hệ thống trước), rồi lấy code mới (`KHOI-DONG-THU-CONG.md`, mục "Cập nhật lên bản web app mới").
- [ ] Khởi động bằng `Khoi-dong-AIoT.bat` như thường lệ: lần đầu nó tự build web app và backend (vài phút), thấy `[Canh bao] Khong build duoc web app` thì build tay theo mục trên. Board chạy firmware hiện tại, không nạp lại.
- [ ] Điện thoại đã cài và tin CA qua `http://<IP laptop>:3100/trust`.
- **Gửi lại:** dòng log có `Server is listening ... (WEB_APP_ROOT=app)` và (lần đầu) dòng `[DB] Backup before upgrade: ...`.
- Muốn xem giao diện trước khi có mạch: `npm run demo` (README, mục "Web app"; tài khoản `demo` / `demo1234`, dữ liệu mẫu, không đụng `backend\data`).

## Mức 1

### 1. Quay lui thử
- [ ] Thêm `WEB_APP_ROOT=legacy` vào `backend\.env`, tắt rồi bật lại hệ thống. Mở `http://localhost:3100/dashboard`: thấy dashboard cũ.
- [ ] Đặt lại `WEB_APP_ROOT=app` (hoặc xóa dòng), khởi động lại. Mở `http://localhost:3100/`: vào app mới.
- **Gửi lại:** ảnh dashboard cũ, ảnh app mới sau khi trở lại.

### 2. LAN không Internet
Ngắt WAN của router/laptop, tắt dữ liệu di động; điện thoại ở Wi-Fi/hotspot cùng laptop.
- [ ] Mở `https://aiot.local:3443` bằng **tab ẩn danh**, đăng nhập.
- [ ] Bật rồi tắt đèn: thấy **Đã xác nhận**. Phát rồi dừng một bài. Gõ "bật đèn" ở ô lệnh.
- [ ] Mở bàn phím ở ô lệnh: nút Gửi không bị che.
- [ ] Đặt lịch bật đèn 2 phút sau, **đóng tab**, chờ: đèn đổi.
- [ ] Nói vào micro board: "trợ lý, tắt đèn". Mở **Hội thoại** và **Hệ thống** (tab Thêm).
- **Gửi lại:** ảnh "Đã xác nhận"; ảnh lịch đã chạy (mở lại app sau khi đèn đổi); ảnh lượt nói trong Hội thoại (chữ nghe được, kết quả Qwen, đường TTS); ảnh màn Hệ thống; ảnh ô lệnh khi bàn phím mở.

### 3. Tunnel + PWA
Tắt Wi-Fi điện thoại, dùng dữ liệu di động.
- [ ] Mở URL **tunnel cố định**, đăng nhập, bật/tắt đèn: thấy Đã xác nhận.
- [ ] Thêm vào Màn hình chính (Android: ⋮ → Cài đặt ứng dụng; iPhone: Chia sẻ → Thêm vào MH chính), mở lại từ biểu tượng.
- [ ] Tắt tunnel (đóng cloudflared hoặc ngắt mạng laptop ra Internet), bật lại Wi-Fi điện thoại, mở `https://aiot.local:3443`: điều khiển đèn vẫn chạy.
- **Gửi lại:** ảnh app mở từ biểu tượng (thấy đã đăng nhập, Đã xác nhận); ảnh điều khiển qua LAN khi tunnel tắt.

### 4. Đo độ trễ
- [ ] Mở `<URL tunnel>/app/?do-tre=1`, để chạy đủ 30 sự kiện.
- [ ] Rút nguồn ESP32, chờ app báo **ESP32: Ngoại tuyến**, rồi cắm lại.
- **Gửi lại:** ảnh bảng p95 (mục tiêu ≤ 3 giây qua tunnel); ảnh app lúc báo offline và số giây từ lúc rút tới lúc báo.

## Mức 2 (sau khi gói Push đã merge)

### 5. Cảnh báo
- [ ] Màn **Cảnh báo**: đặt tạm ngưỡng nhiệt cao thấp hơn nhiệt độ phòng. Chờ quá thời gian giữ (mặc định 60 giây).
- [ ] Thấy đúng **một** cảnh báo "Đang xảy ra". Trả ngưỡng về cũ.
- **Gửi lại:** ảnh cảnh báo; ảnh ngưỡng đã trả về.

### 6. Push
- [ ] Trên PWA mở từ biểu tượng (origin tunnel cố định), đăng nhập → Thêm → **Thông báo** → **Bật thông báo**, cho phép.
- [ ] Khóa máy, lặp lại bước 5.
- **Gửi lại:** ảnh thông báo trên màn hình khóa.

### 7. Luật tự động (một lần)
- [ ] Màn **Luật tự động**: bấm "Dùng mẫu: bật đèn khi độ ẩm vượt ngưỡng đủ lâu", sửa ngưỡng độ ẩm thấp hơn độ ẩm phòng và thời gian giữ 10 giây, Lưu. Tắt đèn rồi chờ.
- [ ] Đèn tự bật; dòng kết quả ghi "Đã chạy" và "Đèn: ESP32 đã xác nhận". Xóa luật.
- **Gửi lại:** ảnh dòng kết quả.

### 8. (Tùy chọn) Tắt Ollama
- [ ] Tắt Ollama (biểu tượng khay → Quit). Trong 15 giây, màn **Hệ thống** báo Ollama lỗi; đèn vẫn bật/tắt được. Bật lại Ollama.
- **Gửi lại:** ảnh màn Hệ thống lúc lỗi.

## 9. Thử nhanh với model thật (khi máy rảnh, không chạy gì khác)

Bot không chạy được bước này (cần RAM cho Ollama + PhoWhisper). Làm trên máy demo, đóng trình duyệt nặng và cửa sổ khác.
- [ ] Mở Task Manager → tab Performance → Memory. Ghi RAM đang dùng trước khi bắt đầu.
- [ ] Khởi động bằng `Khoi-dong-AIoT.bat`, chờ dòng `Local LLM ready`.
- [ ] Gõ "bật đèn" trong app, rồi nói vào micro board "trợ lý, mấy giờ rồi".
- [ ] Mở **Hệ thống** (lượt gần nhất) và **Hội thoại** (lượt vừa nói).
- **Gửi lại:** RAM trước và **cao nhất** trong lúc nói (đọc ở Task Manager); ảnh lượt gần nhất ở màn Hệ thống (thời gian ASR, LLM, TTS, tổng); ảnh lượt trong Hội thoại.

## Sau buổi demo thật

Khi bước 1 đã đạt và đã demo xong một lần, báo Ronaldo để giao việc nhỏ xóa `dashboard.html` và `mobile.html` (SPEC 2).
