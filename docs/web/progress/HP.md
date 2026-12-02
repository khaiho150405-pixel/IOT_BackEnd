# Tiến độ gói HP (HG + PW gộp: hẹn giờ, lịch đèn; PWA, chuyển URL, ngoại tuyến)

Nhánh web/hp (từ feature/web-app 38e924e). Chạy lại: `npm ci` trong backend/ và frontend/ nếu thiếu node_modules; đặt `NPM_CONFIG_CACHE=F:/npm-cache-aiot`, `PLAYWRIGHT_BROWSERS_PATH=F:/playwright-browsers-aiot`, `AIOT_E2E_LOCK=F:/HK1_Nam04/IOT/.e2e.lock`, rồi `npm run check` ở gốc (e2e 390 px).

## HG: thiết kế
- `web/schedules/next-run.ts`: tính lần chạy kế thuần (Asia/Ho_Chi_Minh = UTC+7 cố định, không DST), một lần (`date`) hoặc theo thứ (`days`).
- Bảng `web_schedules`, `web_schedule_runs` (migration 0050). Id lần chạy `<lịch>@<giờ đến hạn ISO>` là khóa chính: chèn được mới chạy, nên một lần kích hoạt không bao giờ chạy hai lần (hai tick, khởi động lại, hai tiến trình).
- `ScheduleService`: CRUD có `version` (sai → 409 `VERSION_CONFLICT`, cập nhật so-và-đặt theo version), bộ thực thi trong NestJS kiểm mỗi giây theo `WebClock` (đồng hồ e2e), chạy khi mọi tab đóng. Khởi động lại: lần chạy còn `running` → "Chưa xác nhận" (không gửi lại), lần đã quá hạn → "Bỏ lỡ", không bù; trễ quá 1 phút khi đang chạy cũng là "Bỏ lỡ". Đèn qua `DeviceControlService.setLed` (actor `system`, requestId = id lần chạy). Offline → thất bại, không phát lại. Mất ACK → "Chưa xác nhận", đối chiếu đèn khi board báo trạng thái. Sự kiện live `schedule.changed`/`schedule.ran`.
- Hẹn đếm ngược: `GET/POST /devices/:id/timers`, `DELETE .../timers/:timerId` bọc `TimerStore` (giữ tệp JSON và chính sách bù 10 phút); thêm đúng một hàm `TimerStore.cancelOne`.
- Frontend `features/schedules`: màn Lịch (`/lich`, tab Lịch): hẹn đếm ngược (đặt, còn lại, hủy), lịch đèn mới (xem trước hành động, múi giờ, lần chạy kế theo giờ máy chủ), danh sách lịch (lần chạy kế, kết quả/lý do, tạm dừng/bật lại, xóa), lần chạy gần đây. Khóa thay đổi khi mất máy chủ hoặc thiếu quyền; Idempotency-Key theo bản nháp nên bấm hai lần cùng nội dung không tạo hai lịch.

## Đã xong
- HG: backend + migration + ma trận quyền (7 dòng), unit `test/web/schedules.test.ts` (7: lần chạy kế, qua nửa đêm, cuối tuần, một lần, khóa duy nhất với hai bộ chạy, khôi phục/Bỏ lỡ, offline/Chưa xác nhận/đối chiếu, 409), e2e backend `test/e2e/schedules.e2e.ts` (đóng tab, khởi động lại trước giờ chỉ một lần chạy, offline, 409, hẹn), frontend unit 6, e2e `schedules.spec.ts` (3). `npm run check` xanh (unit backend 166, frontend 106, e2e 390: 31/31). Ảnh `frontend/e2e-screenshots/390-lich.png`, `390-lich-ket-qua.png`.

## Còn lại
- PW (đang làm).
