# Tiến độ gói LG2 (chỉnh màn Nhật ký, test chập chờn, lưu lần đổi đèn)

Nhánh `web/lg2` (từ `feature/web-app` 0f8e1fc), thư mục `wt-aiot/web-lg2`. Hợp đồng: `docs/web/CONTRACTS.md` (mục "Nhật ký", "Lần đổi đèn gần nhất", "Giao diện": Sheet, Màn Nhật ký); bảo mật: `docs/web/SECURITY.md` mục 7.

## (1) Bố cục Nhật ký

- [x] Từ 1024 px: bảng shadcn `Thời gian | Mức | Nguồn | Nội dung | Thiết bị | Kết quả`, dòng ~37 px (nội dung một dòng, chi tiết mờ phía sau, cắt `…`), bấm dòng (hoặc nút nội dung, có thể dùng phím) mở Sheet "Chi tiết dòng nhật ký" bên phải. Thanh lọc dính dưới topbar, header bảng dính ngay dưới thanh lọc (đo chiều cao thanh bằng ResizeObserver). "Tải thêm" giữ như cũ.
- [x] Dưới 1024 px: thẻ gọn (padding nhỏ, nội dung ≤ 2 dòng, người/thiết bị/kết quả/chi tiết một dòng mờ), chạm thẻ mở Sheet chi tiết từ dưới lên. Không còn `<details>` trong từng dòng.
- Đo trên demo (`--reset`, 1280×800, có banner demo): Thao tác 13 dòng trong màn đầu, Hệ thống 12, Thiết bị 11/11 (chỉ có 11 dòng); dòng cao 37 px; 390: không cuộn ngang.

## (2) Việt hoá mã hành động

- [x] `frontend/src/features/logs/labels.ts`: một bảng chung (`actionText`, `messageText`) cho mã audit (đèn, nhạc, trợ lý, tài khoản, phòng, thiết bị, thông báo đẩy, cài đặt, quyền bị từ chối, MQTT), lịch, luật, sự kiện thiết bị, loại cảnh báo; mẫu `alert:<loại>` → "Cảnh báo độ ẩm cao", `alert:<loại>:clear` → "Hết cảnh báo …". Mã lạ hiện nguyên văn kèm nhãn "Khác". Dùng cho nội dung dòng khi `message` của backend là mã thô và cho mục "Hành động" trong Sheet chi tiết.
- [x] Unit `labels.test.ts` (4): mã quen, cảnh báo, mã lạ, message.
- Ghi chú: backend vẫn trả `message` = mã thô cho mã nó chưa có nhãn (CSV vì thế vẫn có `alert:humidity_high` ở cột `noi_dung`); không sửa bảng `ACTIONS` của backend để giữ đúng "một bảng chung" ở frontend.

## (3) Bộ lọc

- [x] Máy tính: một hàng (ô tìm có nút kính lúp bên trong, Mức là 3 nút icon có `aria-label`/`title`, Nguồn, khoảng ngày, "Trực tiếp" (tên truy cập "Theo dõi trực tiếp"; hiện đủ chữ từ 1440 px), "CSV" (tên "Xuất CSV"), nút × Xóa lọc). Ở 1280 px một hàng cao 52 px; tab Hệ thống có thêm ô "Đọc từ" nên có thể xuống hai hàng.
- [x] Điện thoại: ô tìm + nút "Bộ lọc (n)" mở Sheet dưới (Mức, Đọc từ, Nguồn, Từ/Đến ngày, Theo dõi trực tiếp, Xuất CSV; chân: Xóa lọc, Xong). Dòng "Đang theo dõi…" vẫn hiện ngoài Sheet.
- [x] `frontend/src/components/ui/sheet.tsx`: không có `@radix-ui/react-dialog` trong node_modules nên tự viết, dựng trên `<dialog>` gốc (`showModal`: giữ tiêu điểm, nền vô hiệu, Esc đóng), bấm nền/× đóng, trả tiêu điểm, khóa cuộn trang. Không thêm dependency.
- [x] Unit `logs.test.tsx` (8): cập nhật cho Sheet Bộ lọc; thêm test bố cục rộng (giả `matchMedia`): bảng, tiêu đề cột, mã Việt hoá, "Khác", mở/đóng Sheet chi tiết.

## (4) Test chập chờn `logs.test.ts` ("device tab: connection events …")

- Nguyên nhân: kết nối, mất kết nối và ACK timeout được ghi trong cùng một mili giây; truy vấn sắp `(at DESC, id DESC)` nhưng `id` là UUID ngẫu nhiên nên thứ tự giữa chúng ngẫu nhiên.
- [x] Backend (`logs.service.ts`, `record`): mỗi sự kiện thiết bị có thời điểm lớn hơn sự kiện trước ít nhất 1 ms (thứ tự xảy ra). Truy vấn/gộp vẫn `(thời điểm giảm dần, id)`.
- [x] Test: kiểm thêm danh sách trả về đúng thứ tự `(thời điểm giảm, id giảm)` và không có hai dòng cùng thời điểm.
- Chạy `logs.test.ts` 5 lần liên tiếp: 12/12 cả 5 lần.

## (5) Lưu thời điểm đổi đèn (`ledAckAt`)

- [x] `AiotGateway.onLedAck(listener)` (+11 dòng ở `backend/src/aiot/aiot.gateway.ts`): trường danh sách listener, `onLedAck`, `emitLedAck` (chỉ `on`/`off`), gọi ở 2 chỗ nhận ACK (ACK đúng hạn và ACK muộn). Mọi đường đổi đèn đi qua `command()` → ACK nên đều được ghi: nút/lịch/luật (`setDashboardLed`), giọng nói và lệnh gõ (lượt hội thoại). Không sửa `aiot.service.ts`.
- [x] Migration `0110_led_acks`: bảng `web_led_acks(deviceId PK, ackAt, enabled)`, một hàng mỗi thiết bị (upsert bằng `save`, ghi tuần tự). Thực thể `WebLedAck` trong `web/device-control/entities.ts`.
- [x] `DeviceControlService.onApplicationBootstrap`: nghe `onLedAck` → `recordLedAck` (bộ nhớ) + lưu DB; đọc bảng lúc khởi động (`restoreLedAcks`, giá trị mới hơn trong bộ nhớ thắng). `setLed` không tự ghi nữa (hook làm thay, thời điểm = lúc nhận ACK).
- [x] Unit: `test/web/led-acks.test.ts` (2: khôi phục, ghi/upsert từ hook), `test/gateway.test.ts` (giọng nói và lệnh gõ gọi hook). E2E backend `test/e2e/device-control.e2e.ts`: lệnh gõ "bật đèn" đổi `ledAckAt`, khởi động lại backend e2e, `ledAckAt` giữ nguyên. E2E frontend `control.spec.ts`: lệnh gõ "tắt đèn" cập nhật "Lần đổi gần nhất", khởi động lại backend, đăng nhập lại vẫn đúng giờ đó.
- `LedControl.tsx`: chỉ sửa chú thích (giá trị nay đã lưu DB, mọi đường đổi đèn).

## Sửa ngoài vùng được giao

| Tệp | Thay đổi |
|---|---|
| `backend/src/aiot/aiot.gateway.ts` | +11 dòng: hook `onLedAck` (được phép theo yêu cầu, < 20 dòng) |
| `backend/src/web/device-control/entities.ts`, `device-control.service.ts`, `ack-times.ts` | trong vùng `device-control/**` |

## Kết quả kiểm (2026-12-03, tuần tự, dưới khóa `.e2e.lock` cho e2e)

- backend: typecheck xanh, lint xanh; `logs.test.ts` ×5 xanh (12/12); `gateway.test.ts` 10/10; `led-acks.test.ts` + `migrations.test.ts` 7/7; e2e `device-control.e2e.ts` 1/1.
- frontend: typecheck xanh, lint xanh, unit logs 12/12, build xanh.
- e2e Playwright `--workers=1`: `logs.spec.ts` 360 4/4, 390 4/4, 1440 4/4 (test bố cục đặt 1280×800); `control.spec.ts` 390 10/10.
- `npm run check` (gốc, giữ khóa e2e): XANH: lint backend/frontend, typecheck backend/frontend, unit backend 234/234, unit frontend 175/175 (22 tệp), build frontend/backend, check:public, e2e backend 4/4, e2e frontend 390 78/78.

## Ảnh (`F:/HK1_Nam04/IOT/demo-screenshots/v2/`)

- Trước: `nhat-ky-thao-tac-1280-truoc.png` (chép từ `nhat-ky-final-1280.png`).
- Sau (demo `--reset`, cổng 3201/3544, dữ liệu trong scratchpad, đã tắt): `nhat-ky-{thao-tac,thiet-bi,he-thong}-{390,1280}-sau2.png`, `nhat-ky-thao-tac-cuon-1280-sau2.png` (đã cuộn: thanh lọc và header dính), `nhat-ky-chi-tiet-1280-sau2.png` (Sheet chi tiết), `nhat-ky-bo-loc-390-sau2.png` (Sheet Bộ lọc). Không có `alert:`/`led:`… thô trong DOM ở cả 6 màn; không có dòng "Khác" trong dữ liệu demo.

## Lệch yêu cầu

- Cột "Thiết bị" chỉ hiện từ 1280 px (1024–1279 px quá hẹp cho 6 cột; thiết bị vẫn có trong Sheet chi tiết).
- Ở máy tính, "Mức" là 3 nút chỉ có icon (tên qua `aria-label`/`title`), "Theo dõi trực tiếp" hiện chữ "Trực tiếp" dưới 1440 px và nút CSV ghi "CSV", để bộ lọc vừa một hàng ở 1280 px.
- Demo chạy với `--data-dir <scratchpad>/.demo` (demo-server bắt buộc thư mục tên `.demo`) thay vì `backend/.demo-lg2`.
