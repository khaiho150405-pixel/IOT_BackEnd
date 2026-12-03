# Tiến độ gói BM (phiên web, Origin/CSRF, ma trận quyền)

Nhánh `web/bm` (tách từ `feature/web-app`). Đọc file này trước khi làm tiếp.

## Đã xong
- Họ phiên cho refresh token (migration `0010_session_family`), `sid` trong access token, logout và dùng lại token thu hồi cả họ, refresh đồng thời xoay một lần.
- `POST /api/auth/web/login|refresh|logout` (cookie `__Secure-aiot_rt`), kiểm Origin, `LogoutHooks` (stub cho PS).
- `/api/live`: Origin lạ 403, logout đóng socket 4401, khách chỉ nhận khóa công khai.
- `@Public()` cho route công khai cũ; sửa lỗi 500 của `PATCH /api/devices/:id` thân rỗng.
- Test: `backend/test/security/` (kiểm kê route, ma trận REST 5 persona, phiên, CSRF, 429, WebSocket, quét rò rỉ phản hồi khách).
- Frontend `src/api/session.ts` dùng cookie, tự khôi phục khi tải lại; `e2e/security.spec.ts`; sửa một test smoke của NF ("tải lại phải đăng nhập lại" → "vẫn giữ phiên").
- `docs/web/SECURITY.md`, mục Backend trong `CONTRACTS.md`.

## Lệnh chạy lại
- `npm --prefix backend test`, `npm --prefix frontend test`.
- e2e (lấy khóa `F:/HK1_Nam04/IOT/.e2e.lock` trước): `npm --prefix frontend run build` rồi `npx playwright test --project=390` trong `frontend/`.
