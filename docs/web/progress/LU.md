# Tiến độ gói LU (luật nếu–thì)

Nhánh `web/lu`, tách từ `feature/web-app` d82011d (đã có CB). Tạm dừng theo lệnh chủ ở 79bf87a, làm tiếp ngày 03/12.

## Đã xong
- **Mỗi luật = một điều kiện + một hành động** (`backend/src/web/rules/schema.ts`, zod, mọi object `strict`: loại hay trường lạ đều là 400 `VALIDATION` "Luật không hợp lệ: …", không lưu):
  - điều kiện: `sensor` {quantity temperature/humidity, operator `>`/`<`, threshold trong dải đo, holdSeconds 0–3600}, `time` {time HH:MM giờ Việt Nam, days 0–6; rỗng = mỗi ngày}, `presence` {to online/offline};
  - hành động: `led` {enabled}, `speak` {text ≤ 200}, `notify` {message ≤ 200};
  - `cooldownSeconds` (mặc định 300), `maxPerHour` (mặc định 6); tối đa 20 luật mỗi thiết bị.
- **Bảng** `web_rules`, `web_rule_runs` (migration `0080_rules`).
- **`RulesService`** (`web/rules/rules.service.ts`):
  - tick 1 giây theo `WebClock` (đồng hồ e2e);
  - **sensor**: đọc `gateway.dashboardDevices()`; mẫu cũ (stale) hoặc board offline coi là sai; giữ đúng đủ `holdSeconds` thì chạy, **một lần cho mỗi đợt đúng**, về sai rồi đúng lại mới chạy tiếp;
  - **time**: `nextRun` của HG (ngày rỗng = cả 7 ngày); trễ hơn 1 phút (máy chủ treo, đồng hồ nhảy) thì ghi `skipped` "Bỏ lỡ", không chạy muộn; đồng hồ lùi thì tính lại;
  - **presence**: `gateway.onPresence` (kết luận của gateway, có từ CB).
  - Mỗi lần kích hoạt chèn dòng run id `<rule>@<khóa kích hoạt>`: insert là khóa, nên một kích hoạt chạy tối đa một lần (kể cả hai tiến trình trên cùng DB).
  - **Bỏ qua (`skipped`) kèm lý do**: board mất / có kết nối trong lúc, hoặc 10 giây sau, hành động đèn hay nói của chính luật đó (không tự lặp; thông báo không chạm board nên không bị chặn kiểu này); còn trong thời gian chờ; đã chạy đủ `maxPerHour` trong một giờ qua.
  - **Kết quả**: `ok`, `unconfirmed` (đèn đã gửi, không có ACK; không gửi lại), `failed` (offline, bận, không tạo được giọng, lỗi), `skipped`. `ledConfirmed` = ESP32 có xác nhận đèn hay không (null với hành động khác).
  - Đèn qua `DeviceControlService.setLed` (actor system, requestId = id run); nói qua `gateway.sayText`; thông báo qua `AlertsService.notice` (hộp Cảnh báo, `NotificationService`).
  - Khởi động lại: run còn `running` thành `unconfirmed`, không chạy lại.
  - Mỗi thay đổi kết quả phát live `rule.ran`.
- **API** `GET/POST/PATCH/DELETE /api/devices/:deviceId/rules[/:ruleId]`: GET `device:view` trả `{ now, rules, runs, limits }`; ghi cần `device:control` + `Idempotency-Key`; PATCH cần `version` (compare-and-set, 409 `VERSION_CONFLICT`). Thêm 4 dòng ma trận bảo mật.
- **Màn "Luật tự động"** `/luat` (tab Thêm, sau Cảnh báo):
  - ba bước **Chọn điều kiện → Chọn hành động → Xem trước** (câu "Nếu … thì …", thời gian chờ, nút Lưu); nút mẫu "bật đèn khi độ ẩm vượt ngưỡng đủ lâu" (độ ẩm > 85 % liên tục 60 giây → bật đèn) nhảy thẳng tới Xem trước;
  - danh sách luật: dòng kết quả lần chạy cuối (Đã chạy / Chưa xác nhận / Lỗi / Bỏ qua + lý do, "Đèn: ESP32 đã xác nhận" hoặc "chưa được xác nhận"), tạm dừng / bật lại, xóa; "Lần chạy gần đây";
  - tải lại khi có `rule.ran`; tài khoản chỉ xem không thấy bộ tạo luật; đủ trạng thái loading / disconnected / forbidden / empty.

## Kiểm thử
- **Unit backend `test/web/rules.test.ts` (11 ca):**
  - zod từ chối 10 dạng sai (loại lạ, trường lạ, ngưỡng ngoài dải, giờ sai, ngày trùng, chữ rỗng / quá dài); giới hạn 20 luật; version compare-and-set;
  - 3 điều kiện × 3 hành động: sensor → đèn (giữ 60 giây, một lần mỗi đợt, ACK), sensor → nói / thông báo; time → đèn / nói / thông báo theo thứ, nhảy giờ quá 1 phút ghi "Bỏ lỡ"; presence → thông báo / đèn / nói (offline: đèn và nói thất bại có lý do, thông báo vào hộp; online: nói);
  - kết quả: ok, unconfirmed (ACK_TIMEOUT, không gửi lại, `ledConfirmed` false), failed (bận, không có giọng, offline), skipped;
  - thời gian chờ; giới hạn mỗi giờ; không tự lặp (board rớt và nối lại trong lúc luật đang nói → `skipped`, chỉ nói 1 lần); hai bộ chạy trên cùng DB chỉ chạy 1 lần; luật tạm dừng không chạy;
  - `gateway.sayText`: online và rảnh → nói, OLED hiện câu; đang bận → `busy`; offline → `offline`; sau đó rảnh lại.
  - `AlertsService.notice` được kiểm qua thông báo của luật (dòng `rule`, `in_app`, phát `alert.opened`).
- **Unit frontend `features/rules/rules.test.tsx` (7 ca):** câu xem trước của 3 × 3 loại; mẫu qua ba bước rồi lưu với Idempotency-Key; tạo time → notify từng bước (nút Tiếp bị chặn khi bước có lỗi); dòng kết quả ok / lỗi / bỏ qua / chưa xác nhận kèm trạng thái đèn; tài khoản chỉ xem; 403; nhãn "Thông báo từ luật" trên màn Cảnh báo.
- **E2E `frontend/e2e/rules.spec.ts` (390):** khách cần đăng nhập; mẫu qua 3 bước (giữ rút còn 3 giây) + chuỗi cảm biến 90 % → bật đèn có ACK, giữ cao không chạy thêm, bố cục, axe, ảnh 390; ngắt ESP32 → thông báo vào hộp Cảnh báo với nhãn "Thông báo từ luật", luật đèn khi offline ghi lỗi; mốc giờ theo đồng hồ e2e → nói (ok hoặc lỗi có lý do tùy stub TTS), nối lại hai lần trong thời gian chờ → lần sau bỏ qua có lý do.
- Ảnh 390: `frontend/e2e-screenshots/390-luat.png` (git bỏ qua).

## Kết quả `npm run check`
- Lần 1 (trên d82011d): e2e 390 đỏ vì máy hết RAM (Chromium "Target crashed"), không phải lỗi test.
- Lần 2, sau rebase lên `feature/web-app` 00a9802 (có AI): lint, typecheck, unit backend 206/206, unit frontend 142/142, build, check:public, e2e backend 4/4 xanh; e2e 390: 50 đạt, 1 hỏng là ca luật mốc giờ / thời gian chờ. Lỗi thật: bộ chặn "sự kiện tự gây" áp cho mọi luật trong 10 giây sau khi chạy, nên lần nối lại ngay sau một **thông báo** bị ghi "do chính luật gây ra" thay vì "thời gian chờ". Sửa: chỉ chặn sự kiện online/offline, và chỉ khi hành động chạm board (đèn, nói); thêm ca unit.
- Lần 3 (e2e sau khi sửa): Claude Code lại dừng tiến trình vì máy thiếu RAM; e2e backend 2/4 (pwa và schedules hỏng sau 0,4–0,7 giây, không có assert nào, trong khi ở lần 2 đều xanh), e2e 390 chưa chạy. Khóa đã tự gỡ.
- Lần 4 (theo Dev, chỉ `rules.spec.ts`, 390, `--workers=1`, dưới khóa): **4/4 xanh** (khách cần đăng nhập; mẫu 3 bước + cảm biến → đèn có ACK; ngắt ESP32 → thông báo + đèn lỗi; mốc giờ → nói, thời gian chờ → bỏ qua có lý do). Bộ e2e đầy đủ đã chạy ở lần 2 (390: 50/51, ca hỏng duy nhất là ca luật đã sửa); lần kiểm tích hợp cuối sẽ chạy cả bộ.

## Lệnh chạy lại
- `npm --prefix backend test`, `npm --prefix frontend test`.
- E2E: `AIOT_E2E_LOCK=F:/HK1_Nam04/IOT/.e2e.lock npm run check` (tự chờ, lấy và chỉ gỡ khóa của mình).

## Lệch PLAN (Dev đã duyệt)
- Sửa ngoài danh sách LU, chỉ thêm, không đổi hành vi cũ:
  - `backend/src/aiot/aiot.gateway.ts`: thêm `sayText(deviceId, text)`, khối riêng ở cuối lớp. Board phải online và rảnh, không chờ; trả `{ delivered, reason: offline | busy | no_voice | interrupted }`. Không đụng luồng lượt hay timer.
  - CB thêm loại `rule`: `alerts/entities.ts` (kiểu), `AlertsService.notice` (một dòng đóng ngay, gửi qua `NotificationService.notify`, phát `alert.opened`), `features/alerts/format.ts` và `AlertsPage.tsx` (nhãn "Thông báo từ luật" kèm nội dung).
- Kết quả "lỗi" trong PLAN là `failed`; thêm `unconfirmed` cho đèn không có ACK (như HG).
- Trạng thái của bộ chạy (đợt đúng của cảm biến, mốc giờ kế) nằm trong RAM: sau khởi động lại, một điều kiện cảm biến đang đúng sẽ đếm giữ lại từ đầu; mốc giờ bị lỡ trong lúc tắt máy không được ghi (khác lịch HG ghi "missed").
- Không có sự kiện live riêng cho thêm/sửa/xóa luật (danh sách `LiveEventType` không thuộc gói); màn tự tải lại sau thao tác của chính nó.
- Test sayText đặt trong `test/web/rules.test.ts` (không sửa `test/gateway.test.ts`).
