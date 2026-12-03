# SPEC.md — AIoT Smart Room cho PC và điện thoại

**Tóm tắt**

- Một PWA tiếng Việt do NestJS phục vụ thay hai giao diện hiện tại. PC và điện thoại dùng chung trạng thái, quyền và đường dẫn đã lưu.
- Khi mất Internet nhưng còn LAN/hotspot, chủ vẫn xem cảm biến, bật đèn, phát nhạc cục bộ, gõ lệnh và chạy lịch. PhoWhisper và Qwen chạy trên laptop sau khi chuẩn bị model.
- Mức 1 hoàn thành đường đi từ lệnh trên điện thoại đến xác nhận của ESP32, kèm lịch sử hội thoại, biểu đồ, CSV và lịch đèn.
- Mức 2 bổ sung cảnh báo, Web Push, luật nếu–thì, giám sát AI và cài đặt trợ lý. Các ngưỡng nghiệm thu dưới đây là mục tiêu đề xuất; chưa có phép đo hiệu năng hoặc thử trên thiết bị thật trong lần soạn này.

## 1. Điểm xuất phát và quyết định

Đối chiếu cây làm việc trên nhánh `feature/voice-assistant`, HEAD `acb9690`, tại `F:/HK1_Nam04/IOT/IOT_BackEnd-merge`. Phần cứng phục vụ một phòng gồm ESP32-S3, micro, loa, OLED, LED WS2812B và DHT22. Laptop chạy NestJS, voice bridge Python, Ollama và broker MQTT nhúng. Hai đối tượng sử dụng giao diện là **chủ phòng** và **khách xem**.

| Phần | Đã có trong nhánh | Việc cần làm |
|---|---|---|
| Thiết bị và dữ liệu live | Firmware gửi gói cảm biến khoảng 2 giây/lần, có RSSI, uptime và mã reset. Gateway đã xét uptime giảm và ghi log. WebSocket trình duyệt `/api/live` so trạng thái mỗi 500 ms, gửi khi thay đổi. | Đưa chẩn đoán vào dữ liệu dành cho chủ, lưu lần khởi động gần nhất và thời điểm mẫu. Tách mất kết nối web–backend khỏi mất kết nối backend–ESP32. |
| Điều khiển và hội thoại | Có API LED chờ ACK, API gõ lệnh tối đa 400 ký tự, thư viện nhạc và luồng phát/dừng. Chat log đã có transcript, intent, reply và thời điểm. Khi không dùng PostgreSQL, mỗi thiết bị chỉ giữ năm lượt gần nhất trong RAM. | Điều khiển nhạc trực tiếp theo mã bài. Lưu và tìm lịch sử hội thoại trong SQLite, thêm độ trễ từng lượt; tiếp tục cấp đúng cửa sổ ngữ cảnh ngắn cho AI. |
| Cảm biến, hẹn giờ và cảnh báo | SQLite qua TypeORM/sql.js đã lưu cảm biến theo phút. Có API lịch sử và ngưỡng nhiệt/ẩm. Timer, alarm và Pomodoro khôi phục từ `.cache/timers.json`. | Tái sử dụng dữ liệu và bộ tính ngưỡng. Thêm CSV, lịch đèn, nhật ký cảnh báo mất kết nối, luật và đăng ký Push. |
| PWA và mạng | Có manifest, service worker, icon, `/trust`, HTTPS nội bộ, mDNS, tunnel cố định và tunnel tạm. Có xác thực HTTP, WebSocket live riêng cho khách và chủ. | Một bản build chứa toàn bộ giao diện, không cần CDN. Duy trì các URL cũ, cơ chế chứng chỉ và giao thức ESP32/MQTT trong quá trình chuyển. |

Nguồn trong repo gồm `README.md`, `KHOI-DONG-THU-CONG.md`, `HOTSPOT-DEMO.md`, `BAO-CAO-TIEN-DO.md`, `src/main.cpp`, `backend/src/main.ts`, các thư mục `network/`, `auth/`, `aiot/`, `backend/scripts/local-voice-bridge.py` và hai script tunnel. Tài liệu hotspot có đoạn cũ nhắc Vosk; luồng nghiệm thu tiếng Việt sử dụng PhoWhisper theo hướng dẫn khởi động và cấu hình model thực tế.

## 2. Kiến trúc frontend và chuyển đổi

**Chọn Vite + React + TypeScript**, mã nguồn tại `frontend/`, đầu ra tại `backend/public/app/`. NestJS phục vụ HTML, JS, CSS, font và biểu đồ từ cùng origin. Dùng một bộ thành phần hiển thị và một lớp gọi API cho cả hai kích thước. Dùng API tương đối và chọn WS/WSS theo origin hiện tại. Không nhúng IP laptop, tên tunnel, khóa hoặc địa chỉ Ollama vào bản build.

**Đọc trạng thái.** Tải snapshot từ `GET /api/devices` (chủ) hoặc `GET /api/public/devices` (khách), sau đó nhận snapshot `devices` qua WebSocket thuần `/api/live`. Giữ giao thức nhận dạng hiện tại bằng bản tin đầu `auth` hoặc `guest`. Access token đi trong bản tin; sau refresh gửi lại thông tin xác thực. Kết quả live mới có ưu tiên hơn snapshot HTTP khởi động đến trễ. Khi socket đứt, hiện dữ liệu cuối với thời điểm, kết nối lại có giãn cách, lấy snapshot mới và đối chiếu các sự kiện bị lỡ bằng cursor. Có thể đọc HTTP mỗi 5 giây khi live lỗi nhưng HTTP còn dùng được. Giao diện không nói chuyện trực tiếp với `/aiot`, MQTT, Ollama hay voice bridge.

**Triển khai không gián đoạn demo.** Mở bản mới tại `/app/` trong lúc đối chiếu trên board thật. Khi đạt Mức 1, cho `/`, `/dashboard` và `/mobile` cùng mở ứng dụng mới. Giữ manifest ID, start URL `/dashboard`, icon, `/sw.js`, `/trust`, `/ca.crt` và các alias API cũ. Cờ triển khai phía NestJS cho phép quay về hai HTML cũ trong một lần khởi động lại. Chỉ bỏ hai HTML sau một buổi demo thật và một lần thử quay lui thành công. Mỗi bản build có phiên bản cache riêng, HTML kiểm tra cập nhật, tài sản mang hash. Service worker chỉ cache vỏ ứng dụng và tài sản công khai; API, hội thoại, CSV, token và phản hồi điều khiển không vào cache.

## 3. Ba tình huống mạng phải phân biệt

| Tình huống | Hành vi người dùng thấy |
|---|---|
| **Còn LAN/hotspot, mất Internet** | Truy cập HTTPS `aiot.local:3443` hoặc IP LAN nằm trong chứng chỉ, sau khi cài và tin CA trên điện thoại qua hướng dẫn `/trust`. PC vẫn chạy backend. Live, điều khiển LED/nhạc cục bộ, lịch, hội thoại đã lưu, cảm biến, luật và cảnh báo trong app tiếp tục hoạt động. Model, thư viện, bài nhạc, giọng Windows và các tài sản web cần được cài trước ngày demo. |
| **Ngoài nhà, có Internet** | Người dùng dùng URL HTTPS của named tunnel, live dùng WSS cùng host. Tunnel hiện có chuyển tới NestJS trên localhost. Dùng tên cố định để cài PWA/đăng ký Push lâu dài; quick tunnel chỉ dùng thử vì URL có thể đổi. Laptop, backend và tunnel đều phải chạy. Phiên PWA/Push gắn riêng với từng origin LAN và Internet. |
| **Điện thoại không tới được backend** | Nếu đã cài PWA thì vẫn mở được vỏ ứng dụng. Hiện “Mất kết nối máy chủ” và thời điểm dữ liệu cuối nếu còn trong bộ nhớ. Khóa điều khiển, hiện “Chưa gửi” cho lệnh chưa gửi, không tự phát lại khi có mạng. Nếu lệnh đã gửi nhưng mất phản hồi, hiện “Chưa xác nhận” và tra lại trạng thái. Lịch/luật đã lưu tiếp tục do backend chạy khi laptop còn hoạt động. |

**Phụ thuộc Internet.** Nhận dạng tiếng Việt PhoWhisper và Qwen có thể chạy cục bộ. Edge TTS cần Internet; khi lỗi chuyển sang giọng Windows đã cài, ưu tiên Microsoft An. Nếu không tạo được âm thanh, vẫn trả chữ trên web/OLED khi thiết bị còn kết nối và báo lỗi giọng. Gemini cần mạng, khóa và quota. Khi người dùng chọn Gemini mà không dùng được, tên provider thực tế và lý do phải hiện rõ; chỉ thử Qwen khi chủ đã bật dự phòng và model sẵn sàng. Khi chọn Qwen, chỉ gửi dữ liệu sang Gemini nếu chủ đã chủ động cho phép dự phòng đám mây. Truy vấn thời tiết bên ngoài báo không lấy được dữ liệu mới hoặc ghi rõ thời điểm cache. Web Push cần đường tới dịch vụ push của trình duyệt. Khi mất WAN, ứng dụng đang mở vẫn nhận cảnh báo qua LAN; khi đóng app, cảnh báo lưu lại để đọc lần sau.

## 4. Màn hình và luồng chính

| Màn hình | Nội dung và thao tác |
|---|---|
| **Phòng** | Trên cùng là trạng thái đường tới máy chủ và trạng thái ESP32. Chủ thấy RSSI theo dBm, uptime, thời điểm và lý do khởi động gần nhất, nhiệt độ, độ ẩm, tuổi mẫu và LED. Khách thấy tên hiển thị, online/offline, cảm biến hiện tại và trạng thái đèn theo view công khai hiện có. Mất tín hiệu thì ghi “Mẫu cuối lúc…” hoặc “Chưa có mẫu”. |
| **Điều khiển** | Bật/tắt đèn, chọn bài có sẵn, phát/dừng và gõ lệnh. LED đi qua “Đang gửi” rồi mới đổi trạng thái đã xác nhận khi có ACK đúng. Thiết bị bận, offline hoặc hết hạn ACK có thông báo riêng. Dừng nhạc phải tác dụng lên phiên phát hiện tại. Nút gõ lệnh hiện câu trả lời và liên kết sang lượt hội thoại. |
| **Hội thoại** | Danh sách mới nhất trước; mỗi lượt có giờ, nguồn mic ESP32 hoặc bàn phím, câu nghe/gõ, intent, câu trả lời, kết quả và độ trễ. Tìm theo chữ, lọc khoảng ngày, intent và nguồn. Lượt cũ thiếu độ trễ hiển thị “Chưa đo”. |
| **Môi trường** | Chọn 24 giờ hoặc 7 ngày gần nhất, xem đường trung bình, min/max, ngưỡng, đơn vị °C/% và khoảng trống khi thiếu mẫu. Nút CSV xuất đúng khoảng và độ chia đang xem. Giải thích rõ “24 giờ gần nhất” thay vì ngầm tính từ đầu ngày. |
| **Hẹn giờ và lịch đèn** | Hẹn đếm ngược, xem/hủy hẹn; chọn giờ bật hoặc tắt LED một lần hay lặp theo thứ trong tuần. Trước khi lưu hiển thị hành động, múi giờ và lần chạy kế tiếp. Hiện kết quả thực thi hoặc lý do bỏ lỡ. |
| **Cảnh báo và tự động hóa** | Xem cảnh báo đang xảy ra, đã phục hồi, lịch sử và quyền Push từng điện thoại. Tạo luật qua ba bước Chọn điều kiện → Chọn hành động → Xem trước. Ví dụ chỉ bật đèn khi độ ẩm vượt ngưỡng đủ lâu. Dòng kết quả cho biết luật nào chạy, lúc nào, đèn có xác nhận hay không. |
| **Hệ thống và trợ lý** | Trạng thái Ollama, model sẵn sàng, voice bridge, CPU/RAM laptop, GPU nếu đo được; thời gian nhận dạng, LLM, TTS của lượt gần nhất. Chủ đổi tên gọi để đánh thức, giọng, Qwen/Gemini, lựa chọn dự phòng và ngưỡng. Sau lưu, hiển thị giá trị đang có hiệu lực; lượt đang chạy dùng cấu hình đã chụp lúc bắt đầu. |

PC dùng thanh điều hướng bên, tổng quan hai cột. Điện thoại có bốn mục **Phòng, Lịch, Hội thoại, Thêm** (tab Hội thoại gồm cả Môi trường); đèn, nhạc và ô lệnh nằm ngay ở Phòng. Vùng chạm trên điện thoại tối thiểu 44 × 44 px (máy tính dùng nút gọn 32–40 px), biểu đồ có bảng số thay thế, trạng thái luôn kèm chữ. Các màn có trạng thái đang tải, chưa có dữ liệu, mất kết nối và thiếu quyền. Khách có nút “Đăng nhập để điều khiển”.

## 5. Hợp đồng API

Đường dẫn tương đối dưới đây đặt sau `/api`; `:id` là thiết bị trong phạm vi quyền của người gọi. Các endpoint đánh dấu **mới** là phần cần xây.

| Nhóm | Giữ lại hoặc bổ sung |
|---|---|
| Phiên và quyền | Giữ `auth/status`, `setup`, `login`, `refresh`, `logout`, `me` dưới `/api/auth`; giữ hai view thiết bị và `/api/live`. Mở rộng snapshot cho chủ với `rssiDbm, uptimeMs, bootAt, resetReason, sampledAt`. Thời điểm boot suy từ giờ nhận trừ uptime phải gắn nhãn ước tính. |
| Điều khiển | Giữ `POST /devices/:id/led` với boolean `enabled`, `POST /devices/:id/text` với `text`. **Mới:** `GET /devices/:id/music/tracks` trả mã và tên, `POST /devices/:id/music/play` nhận `trackId`, `POST /devices/:id/music/stop`. Dùng cùng gateway và thư viện nhạc với luồng giọng nói. |
| Môi trường và chat | Giữ `GET /devices/:id/history?range=24h|7d` cho dữ liệu môi trường. **Mới:** `GET /devices/:id/history.csv?range=…` và `GET /devices/:id/conversations?q=&intent=&source=&from=&to=&cursor=&limit=`. Chat trả `items,nextCursor`, mặc định 30, tối đa 100; thứ tự ổn định theo thời điểm và ID. CSV UTF-8 có thời điểm ISO, số mẫu, trung bình/min/max cho cả hai đại lượng. |
| Hẹn và lịch | **Mới:** `GET/POST /devices/:id/timers`, `DELETE /devices/:id/timers/:timerId`; `GET/POST /devices/:id/schedules`, `PATCH/DELETE /devices/:id/schedules/:scheduleId`. Trả giờ thực thi kế tiếp, trạng thái và kết quả lần gần nhất. |
| Cảnh báo, luật và Push | Giữ `GET/POST /alerts/settings`. **Mới:** `GET /devices/:id/alerts?cursor=…`; `GET/POST /devices/:id/rules`, `PATCH/DELETE /devices/:id/rules/:ruleId`; `GET /push/public-key`, `POST /push/subscriptions`, `DELETE /push/subscriptions/:subscriptionId`. Đăng ký từ thao tác “Bật thông báo”; hủy chỉ tác động đăng ký của phiên/chủ tương ứng. |
| Hệ thống và cấu hình | **Mới:** `GET /system/metrics` trả thông số có đơn vị, phạm vi đo và giờ lấy; `GET/PATCH /assistant/settings` trả trường cho phép chỉnh cùng phiên bản. Kiểm tra Qwen/bridge qua địa chỉ nội bộ cấu hình sẵn; trình duyệt chỉ gọi NestJS. |

Mở rộng kênh live phía chủ bằng thông báo nhỏ có `type, eventId, deviceId, at` cho lượt hội thoại mới, thay đổi lịch và cảnh báo. Client đọc phần chi tiết qua API có quyền. Lệnh thay đổi có ID yêu cầu để bấm hai lần hoặc thử lại cùng ID không tạo hai lịch, hai lượt phát hay hai sự kiện. Xung đột phiên bản/bận trả 409; phiên hết hạn trả 401; thiếu quyền trả 403; dữ liệu sai trả 400; phụ thuộc không sẵn sàng trả mã lỗi ổn định để UI phân biệt. Giữ tương thích HTTP hiện có của LED/text cho các trang cũ.

## 6. SQLite và thực thi phía máy chủ

Dùng chung DataSource TypeORM/sql.js hiện có, mặc định `backend/data/aiot.sqlite` khi chạy từ `backend/`. Thêm migration có phiên bản, sao lưu trước nâng cấp và thử mở lại dữ liệu có từ trước. Không mở hai kết nối sql.js tự lưu cạnh tranh trên cùng tệp. Giữ đường PostgreSQL hiện có hoạt động khi được cấu hình.

| Dữ liệu | Thiết kế |
|---|---|
| Cảm biến và thiết bị | Tái sử dụng `aiot_sensor_readings`: một dòng/thiết bị/phút, có số mẫu và min/max/trung bình. 24h chia 5 phút, 7d chia 30 phút, lưu mặc định 30 ngày. Truy vấn theo thiết bị + thời gian, giữ trung bình có trọng số. Thêm trạng thái chẩn đoán cuối và sự kiện boot. Kết nối lại cùng uptime tăng không tạo boot giả; xử lý tràn bộ đếm millis và dữ liệu firmware cũ thiếu lý do. |
| Hội thoại và đo thời gian | Bổ sung bản SQLite cho chat log, giữ ID, thiết bị, transcript, reply, intent, thời điểm; thêm nguồn, provider thực tế, kết quả và các mốc thời gian có thể null. Lập chỉ mục thiết bị + thời gian + ID. Đo ASR từ lúc đưa audio vào nhận dạng đến khi có chữ, LLM từ gửi yêu cầu đến quyết định, TTS từ yêu cầu đến khi có âm thanh, và tổng từ kết thúc thu/nhận lệnh đến khi có trả lời. Ghi riêng thời điểm gửi audio đầu tiên. Lệnh gõ không có ASR; các khâu song song không cộng cơ học. MVP lưu nhật ký chữ, không lưu audio thô. |
| Hẹn, lịch, luật | Timer cũ tiếp tục qua `TimerStore` và tệp JSON của nó. Lịch đèn mới lưu SQLite với thiết bị, giờ địa phương, múi giờ `Asia/Ho_Chi_Minh`, ngày lặp, hành động, bật/tắt, phiên bản, lần chạy kế. Mỗi luật có loại điều kiện (cảm biến, mốc giờ, chuyển online/offline), toán tử/ngưỡng, thời gian giữ, hành động (đèn, nói, thông báo), thời gian chờ và trạng thái bật. Cấu hình chỉ nhận loại và tham số đã khai báo. |
| Lần chạy và cảnh báo | Lưu khóa duy nhất theo lịch/luật + lần kích hoạt, thời điểm và kết quả; lưu sự kiện cảnh báo mở/đóng, giá trị, ngưỡng và trạng thái gửi. Dùng lại hold/hysteresis của SensorMonitor; mặc định mã hiện tại 16–33 °C, 30–85% RH, giữ 60 giây, biên phục hồi 0,5 °C / 2 điểm %RH. Phát một lần khi đổi trạng thái; tái kích hoạt sau phục hồi. Mất kết nối căn cứ gateway đã kết luận offline, không dùng việc đóng tab web. |
| Cấu hình và Push | Lưu trường không bí mật của trợ lý, ngưỡng, phiên bản và giờ sửa. Nhập ngưỡng cũ từ `alert-settings.json` một lần nếu có, dùng chung bộ kiểm tra của module cảnh báo. Đăng ký Push lưu chủ sở hữu, origin, endpoint duy nhất, khóa đăng ký, ngày tạo/lần thành công và trạng thái. Giới hạn quyền đọc tệp DB; API không trả danh sách endpoint/khóa. Khóa VAPID riêng và khóa Gemini chỉ đặt phía server. |

**Trách nhiệm khi chạy.** Scheduler chạy trong NestJS ngay cả khi mọi tab đóng. Khôi phục lịch sau restart, bỏ qua lịch đèn đã quá hạn và ghi “Bỏ lỡ”; timer nhắc việc cũ giữ chính sách bù hiện có. Lệnh đèn là đặt trạng thái đích, chờ ACK; ESP32 offline thì ghi thất bại, không phát lại khi board trở về. Nếu tiến trình dừng giữa gửi lệnh và nhận kết quả, đánh dấu “Chưa xác nhận”; đối chiếu trạng thái đèn khi có thể, không tự nói hoặc phát nhạc lần hai. Luật chỉ kích hoạt khi điều kiện chuyển sang đúng, có khoảng chờ và giới hạn tần suất; sự kiện do chính luật tạo không tự lặp. “Gửi thông báo” luôn ghi cảnh báo trong app, thử Push nếu có đăng ký, hết hiệu lực thì dọn đăng ký.

**Giám sát AI.** Tách “dịch vụ trả lời”, “model có sẵn” và “lượt gần nhất thành công”. Dùng probe có timeout, cache khoảng 5 giây và không chạy suy luận chỉ để vẽ dashboard. CPU/RAM ghi rõ của máy hay của tiến trình. GPU có tải/VRAM nếu có bộ thu phù hợp; máy CPU-only hiển thị “Không có số liệu GPU”. Với Gemini hoặc lượt xử lý bằng luật mà không tách được ASR/LLM, ghi “Không đo riêng” và tổng thời gian quan sát được.

## 7. Bảo mật khi mở tunnel

- **Chủ** đăng nhập để điều khiển, đọc chat/CSV, tạo lịch và luật, đăng ký Push, xem chẩn đoán và sửa cấu hình. **Khách** chỉ dùng snapshot công khai, gồm định danh mờ, tên hiển thị, online, cảm biến và LED. REST, WebSocket và mọi alias đều thực thi cùng quyền trên server. Giữ ACL MQTT và xác thực firmware riêng. Tài khoản/role cũ không được tăng quyền khi chuyển giao diện. Trang thiết lập chủ lần đầu chỉ hoạt động trực tiếp trên localhost.
- Tận dụng mật khẩu băm scrypt, access token mặc định 15 phút và refresh token xoay vòng mặc định 30 ngày. Với PWA đề xuất phiên web qua cookie refresh `HttpOnly, Secure, SameSite=Strict`, access token trong bộ nhớ; thêm hợp đồng phiên web riêng để các client hiện hữu còn hoạt động. Kiểm Origin/CSRF cho thao tác dùng cookie, giới hạn origin WebSocket. Refresh một lần dùng chung giữa các yêu cầu đồng thời; logout thu hồi phiên, đóng live, hủy liên kết Push của trình duyệt và xóa dữ liệu riêng khỏi màn hình.
- Giữ bộ giới hạn đăng nhập hiện có: 5 lỗi trên cặp tên/IP trong cửa sổ 15 phút khóa 5 phút; 20 lỗi theo một IP trong cửa sổ đó khóa 15 phút. Trả 429 khi đang khóa. Chỉ tin địa chỉ chuyển tiếp từ proxy cục bộ đã biết. Giữ giới hạn client live và giới hạn tốc độ gửi lệnh, kích thước payload, độ dài lời nói và số luật. Lịch hoặc luật tự động vẫn đi qua dịch vụ điều khiển đã kiểm quyền.
- Tunnel chuyển web về NestJS. Không công khai SQLite, thư mục data/log, file cấu hình, khóa CA riêng, khóa Gemini/VAPID, token ESP32, cổng Ollama hoặc voice bridge. Endpoint Push chỉ chấp nhận dịch vụ push HTTPS được hỗ trợ, chặn đích nội bộ và chuyển hướng tùy ý. Nhật ký thao tác ghi chủ thể, thời điểm, thiết bị và kết quả; bỏ token, endpoint Push và nội dung hội thoại khỏi log vận hành mới. Thông báo trên màn hình khóa mặc định chỉ nói có cảnh báo phòng.
- Web Push cần service worker và sự đồng ý của người dùng. Trên iPhone/iPad hỗ trợ, hướng dẫn thêm PWA vào Màn hình chính rồi bấm “Bật thông báo”. Nếu bị từ chối hoặc nền tảng không hỗ trợ, người dùng vẫn có hộp cảnh báo trong app. [Push API](https://developer.mozilla.org/en-US/docs/Web/API/Push_API) · [WebKit về Web Push trên iOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)

## 8. Thứ tự bàn giao và nghiệm thu

**MVP = Mức 1.** (1) Phục vụ app song song, xác thực, live khách/chủ và trạng thái thiết bị. (2) Đèn có ACK, nhạc cục bộ và lệnh gõ. (3) Hội thoại SQLite, biểu đồ và CSV. (4) Hẹn giờ, lịch đèn, hoàn tất kiểm thử LAN/tunnel và chuyển URL cũ. **Mức 2** triển khai theo thứ tự cảnh báo trong app → Push → luật → giám sát AI và cài đặt. Tách Mức 2 thành các đợt độc lập để một người có thể giữ bản Mức 1 dùng được.

| Ca nghiệm thu | Điều kiện đạt |
|---|---|
| LAN không Internet | Ngắt WAN, tắt dữ liệu di động, giữ Wi-Fi/hotspot và backend. Từ trình duyệt mới có CA tin cậy nhưng chưa có cache app, mở được trang, đăng nhập, xem live, bật/tắt đèn có ACK, phát/dừng một bài cục bộ, gõ một lệnh và chạy một lịch đèn khi đóng tab. Trên board thật, thử câu tiếng Việt qua micro với model đã chuẩn bị; ghi nhận chữ, kết quả Qwen và đường TTS thực tế. Không cần tải tài sản web bên ngoài. |
| Tunnel và PWA | Điện thoại tắt Wi-Fi, mở URL tunnel cố định bằng mạng di động, đăng nhập, nhận live, đổi LED và thấy ACK. Cài PWA qua HTTPS tin cậy, mở lại từ icon. Kiểm riêng origin LAN và origin tunnel. Ngắt tunnel trong khi LAN vẫn chạy, xác nhận LAN tiếp tục điều khiển. |
| Độ trễ hiển thị | Đo ít nhất 30 sự kiện mỗi đường bằng dấu thời gian đã đồng bộ hoặc bộ đo cùng đồng hồ. Từ lúc backend nhận mẫu/xác nhận LED đến khi UI vẽ giá trị: mục tiêu p95 ≤ 1,5 giây ở LAN và ≤ 3 giây qua tunnel có mạng ổn định. Báo riêng chu kỳ lấy mẫu firmware khoảng 2 giây, thời gian gửi lệnh→ACK và các lần timeout. Rút nguồn ESP32 rồi đo thời gian gateway phát hiện theo cấu hình heartbeat; sau khi backend kết luận offline, UI phải đạt cùng ngưỡng live. |
| Dữ liệu, hẹn và phục hồi | Với fixture biết trước, biểu đồ 24h/7d và CSV có cùng số điểm, mốc, min/max/trung bình và khoảng trống. Tạo ít nhất 10 lượt chat, restart, tìm đúng lượt đầu bằng từ khóa và intent; lệnh gõ hiện ASR “Không áp dụng”. Đặt lịch đèn rồi restart trước giờ, chỉ ghi một lần chạy và đúng trạng thái cuối. Giả lập offline lúc đến hạn, ghi rõ thất bại/bỏ lỡ. |
| Quyền và phiên | Kiểm API bằng tài khoản thử và khách: khách đọc được đúng view công khai, mọi thao tác đèn/nhạc/chat/lịch/luật/settings/Push và đọc chat/CSV/metrics đều bị từ chối. Refresh, logout và giới hạn đăng nhập cho đúng kết quả. Nội dung trả khách qua live và bản build công khai chứa 0 khóa riêng, token thiết bị hoặc transcript. |
| E2E responsive | Chạy từng luồng khách → đăng nhập → LED → hội thoại → biểu đồ/CSV → tạo/hủy hẹn → đăng xuất ở **360, 390 và 1440 px**. Cả ba kích thước không cuộn ngang trang, không che nút khi mở bàn phím, hiển thị đúng chữ tiếng Việt. Đổi mạng/khôi phục tab không gửi trùng lệnh. Ghi phiên bản trình duyệt, ảnh màn hình và một lần thử điện thoại thật. |
| Mức 2 | Giữ cảm biến ngoài ngưỡng đủ thời gian tạo đúng một cảnh báo; phục hồi rồi vượt lại tạo sự kiện mới. Tách mạng ESP32 sinh một sự kiện offline. Ngắt WAN vẫn thấy cảnh báo trên tab LAN; khi có WAN, điện thoại thật đã cấp quyền nhận Push khi app ở nền. Kiểm đủ ba loại điều kiện và ba loại hành động; ghi được thành công, lỗi và lần bỏ qua. |
| AI và cài đặt | Dừng lần lượt Ollama và bridge trên hệ thử, màn Hệ thống phản ánh đúng dịch vụ lỗi trong ≤ 15 giây mà phần LED/cảm biến còn dùng được. Đổi tên gọi, giọng, provider và ngưỡng trong web, restart, kiểm lượt kế tiếp áp dụng cấu hình đã lưu. Thiếu khóa, thiếu GPU hoặc thiếu giọng có trạng thái giải thích được. |

## 9. Giới hạn và điểm cần xác nhận trước buổi demo

1. Chưa kiểm board, điện thoại, trust CA, chất lượng tunnel, model và giọng Windows trên laptop thật trong lần đọc repo này. Cần ghi rõ model ASR chạy CPU/GPU, browser/OS, bài nhạc và giọng dự phòng có sẵn trên máy demo.
2. “Lần khởi động lại gần nhất” có mã nguyên nhân từ firmware nhưng thời điểm tuyệt đối có thể chỉ ước tính từ uptime. Khi không đủ bằng chứng, giao diện giữ “Không xác định”; không gán lần kết nối lại Wi-Fi thành lần reset.
3. Mức 1 chọn 24 giờ/7 ngày trượt đúng API đang có. Mức 2 chọn **một điều kiện → một hành động cho mỗi luật**. Hai quyết định này giữ khối lượng phù hợp đồ án một người.
4. **Mức 3** dành cho nói qua micro điện thoại, quản lý thư viện nhạc, quản trị nhiều người dùng và OTA. Phần cứng của đồ án giới hạn ở một phòng với các thiết bị đã nêu; camera, điều hòa và nhiều phòng nằm ngoài phạm vi.


---
Trạng thái: ĐÃ DUYỆT. Ronaldo duyệt thay chủ ngày 2026-12-02. Quyết định: Mức 2 dùng một điều kiện và một hành động cho mỗi luật; giữ dashboard.html/mobile.html làm phương án quay lui cho tới sau một buổi demo thật.
