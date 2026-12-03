# Tiến độ gói CB (cảnh báo trong app)

Nhánh `web/cb`, rebase trên `feature/web-app` 3fd6db0 (đã có NB, NF, BM, DK, MT, HT, HG, PW).

## Đã xong
- **Hộp cảnh báo** `web_alert_events` (migration `0060_alerts`, thực thể ở `web/alerts/entities.ts`). Mỗi cảnh báo là một dòng, từ lúc mở tới lúc đóng: loại, thông điệp, giá trị và ngưỡng lúc mở, giờ mở/đóng, giá trị lúc đóng, lý do đóng (`recovered`, `online`, `disabled`, `restart`), trạng thái gửi (`delivery = in_app`, `deliveredAt`).
- **Cảnh báo cảm biến:** `AlertsService` nghe `SensorMonitor.onAlert`. Hold và hysteresis vẫn do monitor quyết như cũ: mặc định 16–33 °C, 30–85 %RH, giữ 60 giây, phục hồi khi đã về trong ngưỡng thêm 0,5 °C hoặc 2 điểm %RH.
  - Mỗi lần đổi trạng thái là một dòng cập nhật và một sự kiện live (`alert.opened` / `alert.closed`, `refId` = ID cảnh báo).
  - Phục hồi xong mà vượt lại thì mở cảnh báo mới.
  - Đang có cảnh báo mở cùng loại thì không mở thêm.
- **Cảnh báo offline** theo kết luận của gateway:
  - Gateway có thêm `onPresence(deviceId, online)`: báo offline khi kết nối của board đóng (kể cả khi gateway cắt vì mất heartbeat), báo online khi board gửi `hello`.
  - Không báo khi kết nối bị thay bằng kết nối mới của chính board, hay khi backend tự tắt.
  - Đóng tab web không ảnh hưởng.
- **Sau khi backend khởi động lại:**
  - cảnh báo cảm biến đang mở được đóng với lý do `restart`; trạng thái của monitor nằm trong RAM, nếu giá trị vẫn ngoài ngưỡng thì monitor mở cảnh báo mới sau thời gian giữ;
  - cảnh báo offline vẫn mở tới khi board gửi `hello`.
- **Ngưỡng lưu SQLite** (`web_alert_settings`, một dòng, có `version`, `updatedAt`, `source`):
  - Lần đầu nhập `alert-settings.json` đúng một lần qua `validateAlertSettings` có sẵn; tệp hỏng thì dùng mặc định.
  - Từ đó database là nguồn chính. `POST /api/alerts/settings` cũ vẫn dùng được; mỗi lần đổi tăng `version` và phát `settings.changed`. Tệp JSON vẫn được ghi để có thể quay lui về bản cũ.
- **`NotificationService.notify(alert, 'opened' | 'closed')`:** ghi vào hộp trong app (`delivery`) và phát sự kiện live. PS mở rộng thêm Push ở đây.
- **API** `GET /api/devices/:deviceId/alerts?cursor=&limit=` (`@Require('device:view')`, thêm một dòng ma trận) trả `{ active, items, nextCursor, settings }`. Lịch sử xếp mới nhất trước, rồi theo ID; mặc định 30, tối đa 100.
- **Màn Cảnh báo** `/canh-bao` (tab Thêm):
  - mục "Đang xảy ra" (kèm thời gian đã kéo dài), "Lịch sử" (đã phục hồi lúc nào, vì sao), ngưỡng đang áp dụng;
  - nhận `alert.opened` / `alert.closed` qua live: tải lại hộp và hiện toast "Có cảnh báo mới.";
  - đủ bốn trạng thái màn hình.

## Kiểm thử
- **Unit backend `test/web/alerts.test.ts` (7 ca):**
  - ngưỡng mặc định, hold 60 giây, biên 0,5 °C, đúng một sự kiện cho mỗi lần đổi trạng thái, vượt lại thì có cảnh báo mới;
  - biên độ ẩm 2 điểm; tắt cảnh báo thì đóng với lý do `disabled`;
  - offline một sự kiện cho mỗi lần mất kết nối, đóng khi `hello`;
  - nhập `alert-settings.json` đúng một lần, có `version`, giữ qua khởi động lại; tệp hỏng thì không nhập;
  - sau khởi động lại: đóng cảnh báo cảm biến (`restart`), giữ cảnh báo offline;
  - phân trang và kiểm tham số.
- **Unit frontend `alerts.test.tsx`:** chữ hiển thị; tải lại khi có sự kiện live; phân trang; trạng thái 403.
- **E2E `alerts.spec.ts` (390), backend khởi động lại với `TUNNEL_HEARTBEAT_MISSES=1`, mọi host ngoài bị chặn:**
  - cảm biến giả 36 °C đủ lâu tạo đúng 1 cảnh báo;
  - 32,6 °C vẫn mở (biên); 30 °C thì phục hồi; vượt lại thì có cảnh báo mới;
  - board ngừng heartbeat (`freeze`) tạo đúng 1 cảnh báo offline, chờ thêm một chu kỳ heartbeat vẫn chỉ 1;
  - tab đang mở nhận mọi thay đổi qua live, không tải lại trang;
  - bố cục và axe.
- **`npm run check` gốc sau rebase lên 3fd6db0:** XANH. Unit backend 181/181, unit frontend 127/127, e2e backend 4/4, e2e 390 43/43 (gồm 3 ca cảnh báo).
- Ảnh 390: `frontend/e2e-screenshots/390-canh-bao.png` (git bỏ qua).

## Lệch PLAN / ghi chú
- **`sensor-monitor.ts`:**
  - thêm `onSettings` và `applySettings` (tách từ `updateSettings`);
  - khi đóng cảnh báo, monitor nay báo giá trị đã về trong ngưỡng thay vì giá trị vi phạm cuối. Nhật ký cũ từng ghi "đã trở lại bình thường: 32,6 °C". Logic hold và hysteresis không đổi.
- **E2E:** hold được rút còn 2 giây qua API ngưỡng có sẵn (trả lại 60 sau mỗi ca), vì chờ 60 giây thật là quá lâu. Hold 60 giây thật được kiểm ở unit với mốc thời gian cho sẵn.
- **Mốc thời gian:** SensorMonitor vẫn dùng giờ nhận mẫu của gateway (`Date.now()`), không dùng `WebClock`. Đổi sang `WebClock` phải sửa gateway ngoài phần offline.
- **Biến môi trường:** sau lần nhập đầu, `ALERT_TEMP_HIGH`… chỉ còn là mặc định cho database mới. Ngưỡng nằm trong database.
- **Cảnh báo offline thừa trong e2e:** mỗi lần fixture e2e đóng rồi nối lại board giả lập (`sim.reset`) cũng tạo một cảnh báo offline và đóng ngay. Đó là kết luận đúng của gateway (kết nối đóng bình thường), nên lịch sử cảnh báo trong e2e có nhiều dòng offline ngắn.
- **Thời điểm mở cảnh báo cảm biến** là lúc đủ thời gian giữ (giữ như mã cũ của monitor), không phải lúc mẫu đầu tiên vượt ngưỡng.
