# Tiến độ gói QA (QA tổng thể, vận hành, checklist chủ)

Nhánh `web/qa`, tách từ `feature/web-app` c485247 (đã có LU; PS chưa merge).

## Đã xong
- `docs/web/OPERATIONS.md` hoàn chỉnh (giữ phần HP, chừa chỗ PS nối phần Push kỹ thuật): khởi động bản mới (`Khoi-dong-AIoT.bat` không tự build), sao lưu `aiot.sqlite` (tự sao `.bak-<giờ>` khi migration, lỗi ghi không nguyên tử đã sửa), LAN không Internet, tunnel cố định/tạm, cài PWA, bật Push, bảng trạng thái, quay lui.
- `KHOI-DONG-THU-CONG.md`: mục "Cập nhật lên bản web app mới" (lệnh từng bước), sửa phần kiểm tra cho app mới.
- `docs/web/CHECKLIST-CHU.md`: PLAN mục 9 thành checklist, mỗi bước có "Gửi lại", thêm bước luật và bước thử model thật.
- `README.md`: mục "Web app (`/app/`)".

## Đang làm / bước kế
1. Rà bảo mật bằng đọc → `docs/web/SECURITY-REVIEW.md`.
2. Chờ Dev báo "PS đã merge" → rebase, `npm run check:full` dưới khóa → `docs/web/ACCEPTANCE.md`.
