# Tiến độ gói NB (nền backend)

Nhánh `web/nb`. Đọc file này trước khi làm tiếp sau khi máy tắt.

## Đã xong
- Dependency NB: cookie-parser, web-push, ESLint (eslint, typescript-eslint), @types.
- `backend/src/web/**`: lỗi có `code` + filter, DatabaseService, migration runner (0001_baseline, 0002_idempotency, sao lưu), IdempotencyStore + `@Idempotent`, LiveEvents + `GET /api/live/events`, `/app/` + `WEB_APP_ROOT`, WebClock + `POST /__test/clock`, stub bảo mật, stub 11 module feature.
- `AuthService.ready()`: SQLite `synchronize:false` + migration trước unifyAccounts (điều phối duyệt).
- `network/live.ts`: phong bì `{type:'event'}` cho chủ, `cursor` trong `ready`, chỗ kiểm origin (stub).
- `test/support`: esp32-sim, stub Ollama và voice bridge; `scripts/e2e-server.mjs` (thư viện + CLI + API điều khiển).
- Gốc: `package.json`, `scripts/check-all.mjs`, `scripts/check-public.mjs`, `scripts/eslint.backend.mjs`.
- Test: 19 unit mới trong `backend/test/web/`, 1 e2e backend trong `backend/test/e2e/`. Unit backend 138/138 xanh.
- `docs/web/CONTRACTS.md` mục Backend.

## Bước kế
- `npm run check` toàn bộ, rebase lên `feature/web-app`, báo worker_done.

## Lệnh chạy lại
- Ở thư mục gốc: `AIOT_E2E_LOCK=F:/HK1_Nam04/IOT/.e2e.lock PLAYWRIGHT_BROWSERS_PATH=F:/playwright-browsers-aiot npm run check`.
- Riêng backend: `npm --prefix backend test`, `npm --prefix backend run test:e2e` (lấy khóa e2e trước).
