# Tiến độ gói NF

Nhánh web/nf. Chạy lại: vào `frontend/`, đặt `NPM_CONFIG_CACHE=F:/npm-cache-aiot` và `PLAYWRIGHT_BROWSERS_PATH=F:/playwright-browsers-aiot`.
Lệnh: `npm run lint`, `typecheck`, `test`, `build`, rồi `npm run e2e -- --project=390` (lấy khóa `F:/HK1_Nam04/IOT/.e2e.lock` trước, gỡ ngay sau).

## Đã xong
- Dependency, cấu hình Vite/TS/ESLint/Vitest/Playwright (3 project 360/390/1440).
- `src/api` (types, errors, session, http, live, connection, services, useCommand), `src/ui`, `src/styles`, `src/app`, stub 9 feature, stub `src/pwa`.
- 72 unit test Vitest xanh; lint, typecheck, build xanh.
- e2e smoke (10 test) xanh ở 390 với server giả `e2e/support/fake-server.ts`.
- `docs/web/CONTRACTS.md` phần Frontend.
- Client live khớp hợp đồng cursor của NB (`{reset, events, cursor}`).

## NF-nối (xong)
- Rebase lên a3fe2ca, global-setup/sim.ts dùng e2e-server thật của NB, xóa fake-server.ts. `npm run check` gốc xanh (e2e 390).

