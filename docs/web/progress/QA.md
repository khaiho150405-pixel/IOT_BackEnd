# Tiến độ gói QA (QA tổng thể, vận hành, checklist chủ)

Nhánh `web/qa`, tách từ `feature/web-app` c485247 (đã có LU; PS chưa merge).

## Đã xong
- `docs/web/OPERATIONS.md` hoàn chỉnh (giữ phần HP, chừa chỗ PS nối phần Push kỹ thuật): khởi động bản mới (`Khoi-dong-AIoT.bat` không tự build), sao lưu `aiot.sqlite` (tự sao `.bak-<giờ>` khi migration, lỗi ghi không nguyên tử đã sửa), LAN không Internet, tunnel cố định/tạm, cài PWA, bật Push, bảng trạng thái, quay lui.
- `KHOI-DONG-THU-CONG.md`: mục "Cập nhật lên bản web app mới" (lệnh từng bước), sửa phần kiểm tra cho app mới.
- `docs/web/CHECKLIST-CHU.md`: PLAN mục 9 thành checklist, mỗi bước có "Gửi lại", thêm bước luật và bước thử model thật.
- `README.md`: mục "Web app (`/app/`)".

- `docs/web/SECURITY-REVIEW.md`: 20 PASS, 1 FAIL Trung bình (log có nội dung hội thoại, có từ trước, chưa sửa vì `xem-giong-noi.ps1` đọc dòng đó; báo Dev), 1 ghi chú Thấp (không có giới hạn tốc độ lệnh REST, như mã gốc), 2 chờ PS. Không có lỗi Chặn/Cao.

- Dev quyết log hội thoại: Trung bình, chấp nhận có điều kiện (không gửi log, không đưa `logs` vào git/tunnel/sao lưu chia sẻ); đã ghi vào SECURITY-REVIEW, OPERATIONS, CHECKLIST-CHU.
- `docs/web/ACCEPTANCE.md` đã dựng (bằng chứng theo ca SPEC 8), chờ số liệu check:full.

## Đang làm / bước kế
1. Chờ Dev báo "PS đã merge" → rebase, `npm run check:full` dưới khóa → `docs/web/ACCEPTANCE.md`.
