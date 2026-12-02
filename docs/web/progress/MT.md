# Tiến độ gói MT (môi trường: biểu đồ + CSV)

Nhánh `web/mt` (tách từ `feature/web-app`).

## Đã xong
- **Backend:**
  - `GET /api/devices/:deviceId/history.csv?range=24h|7d` (`@Require('device:view')`): UTF-8 có BOM, cùng bucket với `GET /history` (5 phút / 30 phút, trung bình có trọng số). Một dòng mới trong `test/security/matrix.ts`.
  - Fixture biết trước `src/web/environment/fixture.ts` cho thiết bị "Phòng mẫu (dữ liệu thử)": khoảng trống, giá trị cực trị, mép cửa sổ 24 giờ không cắt qua dữ liệu. Fixture chỉ nạp khi `AIOT_E2E=1` và `AIOT_E2E_ENV_FIXTURE=1`; không có biến thì fixture bị xóa.
  - `test/web/environment.test.ts`.
- **Frontend `src/features/environment/`:**
  - Màn `/moi-truong` (tab Lịch sử, cần đăng nhập): biểu đồ SVG tự viết (đường trung bình, dải min–max, ngưỡng nét đứt, vùng gạch chéo khi thiếu mẫu, nhãn hai đầu có ngày), bảng số trong `<details>`, nút `csv-export` tải qua `http.fetchRaw`.
  - Nút `range-24h` / `range-7d`, ghi rõ "24 giờ gần nhất tính tới bây giờ".
  - Unit test Vitest.
- **E2E `environment.spec.ts`:** khởi động lại backend e2e với fixture, so biểu đồ ↔ bảng ↔ CSV ở 24 giờ và 7 ngày, chụp ảnh `e2e-screenshots/390-moi-truong-24h.png`, rồi khởi động lại để bỏ fixture.

## Lệnh chạy lại
- `npm --prefix backend test`, `npm --prefix frontend test`.
- E2E (lấy khóa `F:/HK1_Nam04/IOT/.e2e.lock`, chỉ gỡ khóa của mình): `npm --prefix frontend run build`, rồi trong `frontend/` chạy `npx playwright test --project=390`.
