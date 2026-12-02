# Tiến độ gói NB (nền backend)

Nhánh `web/nb`. Đọc file này trước khi làm tiếp sau khi máy tắt.

## Đã xong
- Cài dependency NB: cookie-parser, web-push, ESLint (eslint, typescript-eslint) và @types.
- DB mẫu từ HEAD acb9690 (tài khoản giả): `backend/test/fixtures/aiot-acb9690.sqlite`.
- Điều phối duyệt sửa `AuthService.ready()` (SQLite `synchronize:false` + chạy migration trước unifyAccounts).

## Đang làm
- `backend/src/web/**`: lỗi có `code`, DatabaseService, migration runner, IdempotencyStore, live event + cursor, /app/, WEB_APP_ROOT, đồng hồ e2e, stub module.

## Bước kế
- test/support (esp32-sim, stub Ollama/bridge), scripts/e2e-server.mjs, scripts/check-all.mjs, CONTRACTS.md.

## Lệnh chạy lại
- `npm --prefix backend test` (unit), `npm run check` (toàn bộ, ở thư mục gốc).
