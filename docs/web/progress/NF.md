# Tiến độ gói NF

Nhánh web/nf. Chạy lại: `cd frontend`, đặt NPM_CONFIG_CACHE=F:/npm-cache-aiot và PLAYWRIGHT_BROWSERS_PATH=F:/playwright-browsers-aiot.

## Đã xong
- Dependency, cấu hình Vite/TS/ESLint/Vitest.
- src/api: types, errors, session, http, live, connection, services.
- src/ui, styles, src/app (layout, tổng quan, đăng nhập, Thêm), stub 9 feature, stub pwa.
- tsc, eslint, vite build xanh.

## Đang làm
- Unit test Vitest, e2e giả (frontend/e2e), CONTRACTS.md phần Frontend.

## Bước kế
- Playwright config 3 project (chạy --project=390 khi nhanh), fake server, smoke e2e, axe.
- Sau khi NB merge: rebase, nối backend/scripts/e2e-server.mjs, bỏ server giả.
