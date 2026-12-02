# Tiến độ gói LU (luật nếu–thì): TẠM DỪNG theo lệnh chủ

Nhánh `web/lu`, tách từ `feature/web-app` d82011d (đã có CB).

## Đã xong (chưa chạy test, mới typecheck phần gateway)
- **`backend/src/aiot/aiot.gateway.ts`:** thêm `sayText(deviceId, text)` ở cuối lớp, Dev đã duyệt. Board phải online và rảnh, không chờ; trả `{ delivered, reason: offline | busy | no_voice | interrupted }`. Không đụng luồng lượt hay timer.
- **CB, thêm loại `rule`** (Dev đã duyệt):
  - `alerts/entities.ts`: thêm kiểu `rule`;
  - `AlertsService.notice(deviceId, message)`: một dòng đã đóng ngay, gửi qua `NotificationService.notify`, phát `alert.opened`;
  - `features/alerts/format.ts` và `AlertsPage.tsx`: nhãn "Thông báo từ luật" kèm nội dung.
- **`backend/src/web/rules/schema.ts`** (zod, mọi object `strict`):
  - 3 loại điều kiện: `sensor` {quantity, operator `>`/`<`, threshold, holdSeconds}, `time` {time, days; rỗng = mỗi ngày}, `presence` {to: online/offline};
  - 3 loại hành động: `led` {enabled}, `speak` {text}, `notify` {message};
  - `RuleInput`/`RulePatch` (có `version`), `cooldownSeconds` (mặc định 300), `maxPerHour` (mặc định 6);
  - hàm mô tả bằng tiếng Việt.
- **`backend/src/web/rules/entities.ts`:**
  - `web_rules`;
  - `web_rule_runs`: id = `<ruleId>@<khóa kích hoạt>`, là khóa duy nhất của mỗi lần chạy; `result` gồm ok / unconfirmed / failed / skipped; có `ledConfirmed`.
- **Migration `0080_rules`.**

## Đang dở dang / bước kế
1. **`rules.service.ts`:**
   - CRUD có `version` (compare-and-set như HG), tối đa 20 luật mỗi thiết bị.
   - Bộ chạy tick mỗi 1 giây theo `WebClock`:
     - **sensor:** đọc `gateway.dashboardDevices()`, đếm thời gian giữ bằng `WebClock`, chỉ chạy khi chuyển từ sai sang đúng;
     - **time:** dùng `nextRun` của HG, các ngày rỗng coi như đủ 7 ngày;
     - **presence:** `gateway.onPresence`.
   - Mỗi lần kích hoạt:
     - chèn dòng run (khóa);
     - bỏ qua (`skipped`, kèm lý do) nếu chính luật đang chạy (sự kiện do chính luật tạo ra), còn trong thời gian chờ, hoặc quá `maxPerHour`;
     - còn lại thì chạy hành động: đèn qua `DeviceControlService.setLed` (ACK → ok và `ledConfirmed`; ACK_TIMEOUT → unconfirmed), nói qua `gateway.sayText`, thông báo qua `AlertsService.notice`;
     - phát `rule.ran`.
2. **`rules.controller.ts`:** `GET/POST/PATCH/DELETE /api/devices/:deviceId/rules`. GET cần `device:view`; các route còn lại cần `device:control` kèm `@Idempotent({ required: true })`. Thêm 4 dòng ma trận.
3. **`rules.module.ts`:** import `AlertsModule`.
4. **Unit:**
   - `test/web/rules.test.ts`: 3 điều kiện × 3 hành động; ok / lỗi / bỏ qua; không tự lặp; thời gian chờ; giới hạn mỗi giờ; zod từ chối trường lạ;
   - test `sayText` (online và rảnh, bận, offline);
   - test `AlertsService.notice`;
   - test nhãn "Thông báo từ luật" ở frontend.
5. **Frontend `features/rules`:** ba bước Chọn điều kiện → Chọn hành động → Xem trước, ví dụ mẫu "bật đèn khi độ ẩm vượt ngưỡng đủ lâu", dòng kết quả. `nav` ở tab Thêm.
6. **E2E `rules.spec.ts` (390):** đồng hồ e2e cho mốc giờ, chuỗi cảm biến giả lập, ngắt ESP32; 1 ảnh 390.
7. `npm run check`, rebase `feature/web-app` mới nhất, worker_done.

## Lệnh chạy lại
- `npm --prefix backend run typecheck`, `npm --prefix backend test`, `npm --prefix frontend test`.
- E2E: `AIOT_E2E_LOCK=F:/HK1_Nam04/IOT/.e2e.lock npm run check` (tự lấy khóa và chỉ gỡ khóa của mình).

## Lệch PLAN (Dev đã duyệt)
- Sửa ngoài danh sách LU:
  - `aiot.gateway.ts`: thêm `sayText`, khối riêng ở cuối lớp;
  - CB: loại `rule` (`alerts/entities.ts`, `AlertsService.notice`, `features/alerts/format.ts`, `AlertsPage.tsx`).
