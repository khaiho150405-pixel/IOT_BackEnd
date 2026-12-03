# Tiến độ gói LG3 (Nhật ký: Việt hoá chi tiết và intent, CSV cùng nhãn, nghiệm thu cuối)

Nhánh `web/lg3` (từ `feature/web-app` e25bac2), thư mục `wt-aiot/web-lg2`.

## (1) Chi tiết tiếng Anh → tiếng Việt

- Nguồn: `DeviceControlService` ghi `error.message` của gateway vào `detail` của dòng audit (`led:on` khi mất ACK: "LED acknowledgement timed out"; nhạc: `<bài>: TRACK_NOT_FOUND`...). Lịch/luật ghi `Thất bại: <message>`; sự kiện thiết bị có lý do đóng WebSocket ("hello required"...).
- Cách làm: dữ liệu lưu giữ nguyên (máy đọc được; `LogsService` vẫn nhận ra ACK timeout bằng chuỗi gốc), Việt hoá lúc đọc ở MỘT bảng chung `backend/src/web/logs/labels.ts` (`DETAIL_TEXTS`, `detailText`), dùng cho API (`sources.ts`: audit, lịch, luật, sự kiện thiết bị) và vì thế cho CSV. Cụm chỉ khớp ở đầu chi tiết hoặc sau ": " (lời người dùng giữa câu không bị đổi). Không đổi mã lỗi (`ACK_TIMEOUT`...) hay giá trị lưu.
- Chuỗi đã Việt hoá:

| Gốc | Hiện |
|---|---|
| LED acknowledgement timed out | ESP32 không xác nhận lệnh đèn (quá thời gian) |
| LED acknowledgement mismatch | ESP32 xác nhận sai lệnh đèn |
| Device rejected command / Device disconnected | ESP32 từ chối lệnh / ESP32 mất kết nối |
| Device network too slow / Audio network too slow | Mạng tới ESP32 quá chậm (để gửi âm thanh) |
| DEVICE_OFFLINE / DEVICE_BUSY / TURN_FAILED | ESP32 đang ngoại tuyến / ESP32 đang bận / AI chưa xử lý được câu này |
| TRACK_NOT_FOUND, Track not in music catalog | Bài hát không có trong thư viện |
| Track too large (max 100 MB), Invalid music path, Convert WAV…, các lỗi MP4 (6), Music library supports up to 100 tracks, Duplicate track IDs | tiếng Việt tương ứng |
| Response deadline exceeded / Interrupted / Stopped / Timer due / Rate limit | Quá thời gian trả lời / Bị ngắt giữa chừng / Đã dừng / Hẹn giờ đến lúc / Gửi quá nhanh |
| hello required / invalid message / delivery failed (lý do đóng WebSocket) | chưa gửi lời chào (hello) / tin nhắn không hợp lệ / gửi dữ liệu thất bại |
| version N (assistant:settings) | phiên bản N |
| Tab Thiết bị: "ESP32 không xác nhận lệnh (ACK timeout)" | "ESP32 không xác nhận lệnh (quá thời gian)" |

- Giữ nguyên: "ESP32 offline" trong chi tiết lịch/luật (từ đã dùng khắp màn Lịch/Luật và e2e của các gói đó; ngoài vùng LG3); dòng tab Hệ thống (log console gốc của backend, cố ý không dịch); `req=<id>` cuối chi tiết.

## (2) Intent của trợ lý

- `INTENT_LABELS` (cùng tệp): led_on Bật đèn, led_off Tắt đèn, led_style Đổi màu đèn, music_play Phát nhạc, music_stop Dừng nhạc, chat Trò chuyện, environment Xem nhiệt độ, độ ẩm, time Xem giờ, ngày, weather Xem thời tiết, schedule Hẹn giờ, nhắc việc, briefing Bản tin trong ngày, ignore Bỏ qua (không phải lệnh): đủ `DecisionValue['intent']` của `aiot.service.ts`. "Bật đèn giúp mình -> led_on" → "Bật đèn giúp mình → Bật đèn"; intent lạ: "→ dance (Khác)".

## (3) CSV và hai bảng

- Bảng dùng chung ở backend (`ACTION_LABELS` gộp đủ bảng của frontend LG2: thêm `say`, `room:update`, `mqtt:publish`, lịch/luật, sự kiện thiết bị, loại cảnh báo; `actionLabel` hiểu `alert:<loại>[:clear]`). Nhờ vậy `message` của audit `alert:humidity_high` nay là "Cảnh báo độ ẩm cao" ngay từ backend (LG2 còn để mã thô).
- `GET /api/logs.csv`: `hanh_dong` giữ mã gốc (máy đọc), `noi_dung` và `chi_tiet` là chữ Việt như màn hình; mã lạ: `noi_dung` = "Khác: <mã>".
- Tìm (`?q=`) theo chữ Việt của chi tiết gốc: "quá thời gian" tìm ra dòng có "LED acknowledgement timed out", "thời tiết" tìm `-> weather` (SQL `LIKE` trên chuỗi gốc).
- `frontend/src/features/logs/labels.ts` giữ bản riêng (`ACTION_LABELS`, `INTENT_LABELS`, `DETAIL_TEXTS`, `intentText`, `detailText`, áp vào chi tiết ở bảng, thẻ, Sheet; áp lại lên chữ đã Việt hoá không đổi gì). Unit `labels.test.ts` "this copy equals the shared table of the backend" nhập thẳng `backend/src/web/logs/labels.ts` (tệp không import gì) và so ba bảng + kết quả hàm.
- Sửa nhỏ: "Cảnh báo eSP32 ngoại tuyến" → "Cảnh báo ESP32 ngoại tuyến" (`lowerFirst` không hạ chữ viết tắt).
- Unit: backend `logs.test.ts` +2 ("labels (LG3)", "CSV (LG3)": mã quen, cảnh báo, intent, mã lạ "Khác: robot:dance", không còn tiếng Anh/" -> ", tìm "quá thời gian"); frontend `labels.test.ts` +3. E2E `logs.spec.ts` (bố cục, 3 kích thước): lệnh đèn mất ACK (504) và lệnh gõ "bật đèn giúp mình", kiểm màn và CSV có "(quá thời gian)", "→ Bật đèn", không có "acknowledgement"/" -> ".

## (4) Demo thật

- `npm run demo -- --port 3201 --https-port 3544 --host 127.0.0.1 --data-dir <scratchpad>/lg3/.demo --reset` (demo-server bắt buộc tên `.demo`, như LG2), dưới khóa `.e2e.lock`, tắt ngay sau đó.
- Tab Thao tác: "Gửi câu cho trợ lý · Bật đèn giúp mình → Bật đèn", "Bật đèn · ESP32 không xác nhận lệnh đèn (quá thời gian) · IP 192.168.1.31"; không còn "acknowledgement", "timed out", " -> ", "led_on" trong `main`. CSV demo: 0 dòng chứa chuỗi đó. Ảnh: `F:/HK1_Nam04/IOT/demo-screenshots/v2/nhat-ky-thao-tac-1280-sau3.png`.
- Seed demo (`backend/src/web/logs/demo.ts`) cố ý giữ chuỗi gốc như gateway ghi (để demo đi đúng đường Việt hoá lúc đọc); chỉ thêm chú thích.

## (5) Nghiệm thu cuối `npm run check:full`

Chi tiết: `docs/web/ACCEPTANCE.md` mục "UI mới v2, nghiệm thu cuối (gói LG3)". Một lần trọn bộ 17:13–17:40 (27 phút 28 giây), không bị ngắt vì RAM: lint, typecheck, build, check:public xanh; unit backend 236/236, frontend 178/178 (22 tệp); e2e backend 4/4; e2e frontend 202 đạt, 30 bỏ qua có chủ ý, 2 hỏng (360: 63/15/0, 390: 77/0/1, 1440: 62/15/1).

- Ca hỏng (lỗi test, đã sửa): `logs.spec.ts` "chủ…", bước theo dõi trực tiếp ở 390/1440: đồng hồ e2e bị `rules`/`schedules` của project 360 dời đi, một dòng "Hết cảnh báo" mang giờ 05/01 thành khóa theo dõi nên lệnh đèn mới không bao giờ "mới hơn". Sửa: lọc nguồn "web" trước khi bật theo dõi.
- Chạy lại `logs` + `rules` + `schedules` ở 360/390/1440 đúng thứ tự gây lỗi: 36/36 đạt (3,1 phút).

## Sửa ngoài vùng

Không có (chỉ `backend/src/web/logs/**`, `backend/test/web/logs.test.ts`, `frontend/src/features/logs/**`, `frontend/e2e/logs.spec.ts`, tài liệu). `docs/web/CONTRACTS.md` mục CSV Nhật ký: đã bổ sung (được điều phối cho phép sau nghiệm thu): cột `hanh_dong` giữ mã gốc, `noi_dung`/`chi_tiet` tiếng Việt, mã lạ `Khác: <mã>`, Việt hoá lúc đọc (DB giữ chuỗi gốc), bảng nhãn dùng chung `backend/src/web/logs/labels.ts` và bản riêng `frontend/src/features/logs/labels.ts` có unit đối chiếu.
