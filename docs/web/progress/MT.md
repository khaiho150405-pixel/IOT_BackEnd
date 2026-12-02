# Tiến độ gói MT (môi trường: biểu đồ + CSV)

Nhánh `web/mt`.

## Đã xong
- Backend: `GET /api/devices/:deviceId/history.csv` (UTF-8 BOM, cùng bucket với `/history`), fixture biết trước (`src/web/environment/fixture.ts`) nạp khi `AIOT_E2E=1` và `AIOT_E2E_ENV_FIXTURE=1`, dòng ma trận quyền, `test/web/environment.test.ts`.

## Đang làm
- Frontend `src/features/environment/` (biểu đồ SVG, bảng số, nút CSV), e2e `environment.spec.ts`.
