# Tiến độ gói QA (QA tổng thể, vận hành, checklist chủ): XONG

Nhánh `web/qa`, rebase trên `feature/web-app` 162150e (đã có PS, toàn bộ Mức 1 và Mức 2).

## Đã xong
- `docs/web/OPERATIONS.md` hoàn chỉnh, nối phần Push của PS vào mục 6: khởi động bản mới (`Khoi-dong-AIoT.bat` không tự build), sao lưu `aiot.sqlite` (tự sao `.bak-<giờ>` khi migration, lỗi ghi không nguyên tử đã sửa), LAN không Internet, tunnel cố định/tạm, cài PWA, bật Push, bảng trạng thái, quay lui, log.
- `KHOI-DONG-THU-CONG.md`: mục "Cập nhật lên bản web app mới" (lệnh từng bước), sửa phần kiểm tra cho app mới.
- `docs/web/CHECKLIST-CHU.md`: PLAN mục 9 thành checklist, mỗi bước có "Gửi lại", thêm bước luật và bước thử model thật; nhắc không gửi file log.
- `README.md`: mục "Web app (`/app/`)".
- `docs/web/SECURITY-REVIEW.md`: 23 PASS (gồm Push: ma trận, log không có endpoint, chống SSRF), 1 FAIL Trung bình được Dev chấp nhận có điều kiện (log luồng giọng nói cũ có nội dung hội thoại), 2 ghi chú Thấp (không giới hạn tốc độ lệnh REST như mã gốc; mode 600 của khóa VAPID không có tác dụng trên Windows). Không có lỗi Chặn/Cao.
- `docs/web/ACCEPTANCE.md`: kết quả `check:full` và bằng chứng từng ca SPEC 8.
- Sửa 3 e2e mong manh khi chạy 3 kích thước (push, alerts, rules); nhóm ba spec này 33/33 ở 360/390/1440.

## Kết quả
- `check:full` lần 1: lint, typecheck, unit backend 216/216, unit frontend 151/151, build, check:public, e2e backend 4/4 xanh; e2e frontend 164 đạt, 4 bỏ qua có chủ ý, 6 hỏng (lỗi test, đã sửa).
- Chạy lại cả ba kích thước bị Claude Code dừng vì thiếu RAM; chạy theo nhóm ba spec đã sửa: 33/33.

## Còn lại (sau lần chạy cuối check:full trọn bộ XANH, 170/174 đạt + 4 bỏ qua có chủ ý)
- (Đã làm: check:full trọn bộ xanh trên f3949e0, 23 phút 41 giây.)
- Checklist chủ (`CHECKLIST-CHU.md`), gồm thử nhanh với model thật.
- Khuyến nghị: cờ `LOG_CONVERSATION` (SECURITY-REVIEW L1).
