# AIoT Smart Room · Web app · Kế hoạch triển khai

**Đầu vào:** `web-app-docs/SPEC.md`, đã duyệt ngày 02/12/2026 (Mức 2 mỗi luật một điều kiện và một hành động; giữ `dashboard.html`/`mobile.html` để quay lui tới sau một buổi demo thật). Repo `IOT_BackEnd-merge`, nhánh `feature/voice-assistant`, HEAD `acb9690`.

**Cách chạy:** mỗi gói do một worker AI làm trong workspace riêng, trên nhánh `web/<mã>` tách từ nhánh tích hợp `feature/web-app` (tách từ `feature/voice-assistant`). Ronaldo merge vào nhánh tích hợp. Tối đa 2 gói chạy song song.

## 1. Tóm tắt

- **Quy mô:** 14 gói, 8 đợt. Mức 1 gồm 9 gói ở đợt 0–4 và kết thúc bằng gói cổng nghiệm thu G1. Mức 2 gồm 4 gói ở đợt 4–6, chia theo thứ tự của SPEC: cảnh báo, Push, luật, giám sát AI. Gói cuối QA chạy ở đợt 7.
- **Song song:** NB ∥ NF (nền backend và nền frontend, hợp đồng giữa hai gói chốt sẵn ở mục 3) → BM ∥ DK → HT ∥ MT → HG ∥ PW → G1 ∥ CB → PS ∥ LU → AI → QA.
- **Đường găng:**
  - Mức 1: NB → DK → HG → G1.
  - Toàn bộ: thêm → CB → PS → QA.

  Lý do: DK sửa `aiot.gateway.ts` trước, nên các gói khác đụng gateway (HT, CB, AI) đều xếp sau DK và không chạy song song với nhau.
- **RAM 16 GB:** worker không chạy Ollama hay PhoWhisper thật. E2E chạy backend thật cùng ESP32 giả lập, Ollama giả và voice bridge giả, khoảng 1–1,5 GB mỗi gói. Chỉ QA (chạy một mình ở đợt 7) được thử nhanh với model thật. Board, điện thoại và tunnel thật gom vào **một** checklist cho chủ ở mục 9.
- **Bảo mật** có gói riêng (BM, `claude-ext`), làm ngay sau nền. BM dựng thêm một test kiểm kê route: route mới nào chưa khai báo quyền thì `npm run check` báo đỏ. Push có phần bảo mật riêng trong PS.

| Đợt | Ô 1 | Ô 2 | Ghi chú |
|---|---|---|---|
| 0 | **NB** Nền backend · claude-ext | **NF** Nền frontend · claude | Merge NB trước NF |
| 1 | **BM** Phiên web, CSRF/Origin, ma trận quyền · claude-ext | **DK** Phòng + điều khiển (LED/ACK, nhạc, lệnh gõ) · claude | |
| 2 | **HT** Hội thoại SQLite + độ trễ · codex | **MT** Môi trường: biểu đồ + CSV · antigravity | MT chỉ cần NB, NF; ô nào rảnh sớm thì chạy MT sớm |
| 3 | **HG** Hẹn giờ + lịch đèn · claude | **PW** PWA, chuyển URL, ngoại tuyến · claude | |
| 4 | **G1** Cổng nghiệm thu Mức 1 · codex | **CB** Cảnh báo trong app · antigravity | CB chỉ merge sau G1 |
| 5 | **PS** Web Push · claude-ext | **LU** Luật nếu–thì · claude | |
| 6 | **AI** Giám sát AI + cài đặt trợ lý · codex | (trống, đệm cho vòng sửa) | |
| 7 | **QA** QA tổng thể, vận hành, checklist chủ · claude | | Chạy một mình, được dùng model thật |

**Kéo việc:** khi một ô rảnh, chạy gói đầu tiên đã đủ phụ thuộc theo thứ tự ưu tiên DK, BM, MT, HT, HG, PW, G1, CB, PS, LU, AI, QA. Gói Mức 2 chỉ được merge khi G1 đã merge, để nhánh tích hợp luôn giữ một bản Mức 1 dùng được.

## 2. Phụ thuộc và nhu cầu chạy

"Phụ thuộc" là các gói phải **đã merge** vào `feature/web-app` trước khi bắt đầu. Cột "Chạy khi kiểm" cho biết gói cần gì lúc chạy `npm run check`: "E2E giả lập" nghĩa là backend thật + ESP32 giả lập + Ollama/bridge giả + Chromium, không có model thật.

| Gói | Phụ thuộc | Lý do | Chạy khi kiểm |
|---|---|---|---|
| NB | (không) | | Unit backend; backend thật với giả lập ESP32 |
| NF | (không, hợp đồng ở mục 3) | Nối e2e vào `e2e-server` của NB sau khi NB merge | Unit frontend; E2E giả lập (smoke) |
| BM | NB, NF | Sửa `session.ts` của NF, middleware của NB | Unit backend; E2E giả lập |
| DK | NB, NF | | E2E giả lập |
| HT | NB, NF, DK | Đụng gateway sau DK; ô lệnh gõ của DK liên kết sang lượt hội thoại | E2E giả lập |
| MT | NB, NF | | E2E giả lập |
| HG | NB, NF, DK | Bật/tắt đèn qua `DeviceControlService` có ACK | E2E giả lập (đồng hồ điều khiển được) |
| PW | NB, NF, BM, DK | Cần phiên cookie cho lúc tải lại; trạng thái "Chưa gửi" và "Chưa xác nhận" cho lệnh | E2E giả lập |
| G1 | mọi gói Mức 1 | | E2E giả lập ở 360/390/1440 |
| CB | NB, NF, DK, HT (bắt đầu được ngay ở đợt 4; merge sau G1) | Sự kiện offline từ gateway | E2E giả lập |
| PS | CB, BM | "Gửi thông báo" dựa trên cảnh báo; logout gỡ đăng ký | Unit backend; E2E giả lập với dịch vụ push giả |
| LU | CB, HG | Dùng cảnh báo, điều khiển đèn và bộ thực thi lịch | E2E giả lập |
| AI | G1, HT | Chụp cấu hình lúc bắt đầu lượt, sửa `aiot.service.ts` sau HT | E2E giả lập (tắt/bật Ollama giả và bridge giả) |
| QA | tất cả | | Toàn bộ, cộng một lần thử nhanh với model thật |

## 3. Quy ước chung (NB và NF dựng; đóng băng khi cả hai đã merge)

NB và NF viết phần này vào `docs/web/CONTRACTS.md` (tối đa hai trang). Worker các gói sau chỉ đọc file đó cùng mục gói của mình.

### 3.1 Cấu trúc repo và quyền sở hữu

```
package.json              chỉ có script, không dùng workspaces           NB
scripts/check-all.mjs     runner cho npm run check (Node, chạy trên Windows)  NB
backend/                  NestJS hiện có
  src/main.ts             chỉ NB sửa; DK được sửa riêng hai handler LED/text
  src/web/index.ts        danh sách module web, đăng ký sẵn mọi module    NB
  src/web/db/             DatabaseService, migration runner, idempotency  NB
  src/web/db/migrations/  mỗi gói một khoảng số riêng (3.4)               theo gói
  src/web/live/           phong bì sự kiện + cursor                       NB
  src/web/security/       middleware Origin/CSRF, origin WS (stub)        NB → BM
  src/web/<feature>/      session, device-control, music, conversations,  theo gói
                          environment, schedules, alerts, push, rules,
                          system, assistant-settings (stub do NB tạo)
  test/support/esp32-sim.ts    ESP32 giả lập                              NB
  test/support/stubs/          Ollama giả, voice bridge giả, push giả     NB (push giả: PS)
  scripts/e2e-server.mjs       chạy backend cô lập cho e2e                NB
  public/app/              đầu ra build của frontend, bỏ qua trong git
frontend/                 Vite + React + TS strict                       NF
  src/app/  src/api/  src/ui/  src/styles/                                NF
  src/api/session.ts                                                      NF → BM
  src/pwa/                                                                NF (stub) → PW
  src/features/<feature>/  room, control, conversations, environment,     theo gói
                          schedules, alerts, push, rules, system
  e2e/fixtures/  e2e/<feature>.spec.ts  e2e/acceptance/                  NF / theo gói / G1, QA
docs/web/                 CONTRACTS.md, API.md, OPERATIONS.md, ...
```

- **Module backend:** NB tạo sẵn stub rỗng cho mọi module trong `src/web/<feature>/` và đăng ký vào `AppModule` qua `src/web/index.ts`. Các gói chỉ điền module của mình, không sửa `main.ts` hay `index.ts`.
- **Route frontend:** NF tạo sẵn `routes.tsx` và `nav.ts` (stub) cho từng feature; mục nào chưa có thì không hiện trên menu. Router chung không ai sửa.
- **Không thêm dependency sau nền.** NB cài sẵn `cookie-parser`, `web-push`, ESLint cho backend. NF cài sẵn React, React Router, Vite, Vitest, Testing Library, Playwright, `@axe-core/playwright`, ESLint. Biểu đồ vẽ bằng SVG tự viết. Gói nào cần thêm thì hỏi điều phối.
- **Không đụng tới:** firmware (`src/`, `include/`, `platformio.ini`), giao thức ESP32/MQTT, `backend/.env`, `backend/data/` (có hash mật khẩu và `auth-secret` thật), các script khởi động `.bat` (chỉ QA được cập nhật hướng dẫn).

### 3.2 Hợp đồng API (bổ sung cho SPEC 5)

- **Lỗi:** giữ thân lỗi mặc định của Nest (`statusCode`, `message`) để hai trang cũ vẫn đọc được, và thêm `code` ổn định. Mã trạng thái: giữ như hiện tại cho lỗi đã có (`DEVICE_OFFLINE` → 404, `DEVICE_BUSY` → 409, `TURN_FAILED` → 502) để hai trang cũ không đổi hành vi; `ACK_TIMEOUT` → 504; `DEPENDENCY_UNAVAILABLE` (kèm `dependency`: `ollama`, `bridge`, `gemini`, `tts`) → 503; `VERSION_CONFLICT` → 409; `REQUEST_IN_PROGRESS` → 409; `VALIDATION` → 400; `UNAUTHENTICATED` → 401; `FORBIDDEN` → 403; `RATE_LIMITED` → 429. NB viết một exception filter dùng chung.
- **Chống gửi trùng:** mọi lệnh thay đổi từ app mới gửi kèm header `Idempotency-Key` (UUID). NB dựng `IdempotencyStore` trên SQLite:
  - Cùng khóa, cùng người, cùng route: trả lại kết quả đã lưu.
  - Lệnh trước còn đang chạy: trả 409 `REQUEST_IN_PROGRESS`.
  - Khóa giữ 24 giờ.
  - Endpoint cũ không bắt buộc header này.
- **Live:** giữ `/api/live`, bản tin đầu là `auth` hoặc `guest`. NB thêm cho kênh chủ phong bì `{ type: 'event', event: { type, eventId, deviceId, at } }`, bộ đệm vòng 500 sự kiện, và `GET /api/live/events?after=<eventId>`. Khi cursor đã quá cũ, server trả `{ reset: true }` và client tải lại snapshot. Loại sự kiện đặt tên `conversation.created`, `schedule.changed`, `schedule.ran`, `alert.opened`, `alert.closed`, `rule.ran`, `settings.changed`.
- **Hai trạng thái kết nối tách riêng:** `server` (web ↔ backend: `online`, `reconnecting`, `offline`) và `device` (backend ↔ ESP32: `online`, `offline`, `unknown`, kèm `lastSampleAt`).

### 3.3 Client frontend (NF)

- **`api/http.ts`:** URL tương đối; ánh xạ lỗi theo `code`; tự gắn `Idempotency-Key`. Kết quả lệnh có các trạng thái: `sending` → `confirmed` | `failed` | `unconfirmed` (đã gửi nhưng mất phản hồi, sau đó tra lại trạng thái) | `not-sent` (mất kết nối trước khi gửi). Lệnh không bao giờ tự phát lại.
- **`api/live.ts`:** chọn WS/WSS theo origin hiện tại. Nối lại có giãn cách. Dữ liệu live mới thắng snapshot HTTP đến trễ. Bù sự kiện bị lỡ bằng cursor. Khi live lỗi mà HTTP còn dùng được thì đọc HTTP mỗi 5 giây. Gửi lại thông tin xác thực sau mỗi lần refresh.
- **`api/session.ts`:** access token chỉ giữ trong bộ nhớ; refresh chạy một lần và dùng chung cho mọi yêu cầu đồng thời. NF dùng tạm API token hiện có (tải lại trang là phải đăng nhập lại). BM chuyển sang cookie.
- **Giao diện:** tiếng Việt, font hệ thống (Segoe UI, Roboto, SF; không tải font ngoài). Sáng/tối theo hệ thống. Một màu nhấn, nền trung tính. Trạng thái luôn có biểu tượng kèm chữ: ✓ Đã xác nhận · … Đang gửi · ! Chưa xác nhận · × Lỗi · ○ Ngoại tuyến. Vùng chạm trên điện thoại tối thiểu 44 × 44 px (máy tính: nút gọn 32–40 px, theo góp ý của chủ 03/12, gói UI-A). Mọi màn có bốn trạng thái: đang tải, chưa có dữ liệu, mất kết nối, thiếu quyền. Khách thấy nút "Đăng nhập để điều khiển".
- **Bố cục:** PC có thanh điều hướng bên, tổng quan hai cột. Điện thoại có 4 tab Phòng, Lịch, Hội thoại (gồm cả Môi trường), Thêm; tên tab lấy từ mục đầu của tab nên trùng tên ở thanh bên (gói UI-A); đèn, nhạc và ô lệnh nằm ngay ở tab Phòng.
- **Mã test (`data-testid`):** `conn-server`, `conn-device`, `led-toggle`, `cmd-state`, `track-<id>`, `music-stop`, `text-input`, `text-send`, `chat-item-<id>`, `range-24h`, `range-7d`, `csv-export`, `schedule-save`, `timer-cancel-<id>`, `logout`. Ưu tiên truy vấn theo role và tên.

### 3.4 SQLite và migration (NB)

- **Một DataSource:** mọi store mới lấy DataSource qua `DatabaseService`, bọc `AuthService.storage()` hiện có. Không mở kết nối sql.js thứ hai lên cùng tệp.
- **Migration có phiên bản:**
  - Bảng `web_migrations`. Migration `0001_baseline` khớp đúng schema mà `synchronize` đang tạo (dùng `IF NOT EXISTS`).
  - Từ đó với SQLite đặt `synchronize: false`. Đường PostgreSQL giữ hành vi hiện tại: thực thể mới vẫn đăng ký để `synchronize` tạo bảng. Máy chủ không có PostgreSQL, nên chỉ có test schema cho đường này.
  - Trước khi nâng cấp, sao tệp thành `aiot.sqlite.bak-<thời điểm>`.
  - Test bắt buộc: mở một DB mẫu do code ở HEAD `acb9690` sinh ra (tài khoản giả), nâng cấp, dữ liệu còn nguyên.
- **Khoảng số migration theo gói** (để hai gói song song không trùng số): NB 0001–0009 · BM 0010–0019 · DK 0020–0029 · HT 0030–0039 · MT 0040–0049 · HG 0050–0059 · CB 0060–0069 · PS 0070–0079 · LU 0080–0089 · AI 0090–0099.

### 3.5 Môi trường kiểm thử và `npm run check`

- **`backend/scripts/e2e-server.mjs`** (NB; NF nối vào): chạy backend bằng `tsx src/main.ts` với cwd `backend/` và môi trường cô lập:
  - cổng ngẫu nhiên cho `PORT`, `HTTPS_PORT`, `MQTT_PORT`; `MDNS_ENABLED=false`;
  - `AUTH_DB_FILE` và thư mục cache tạm (NB thêm biến cho đường dẫn `.cache`);
  - `OWNER_USERNAME`/`OWNER_PASSWORD` giả;
  - `OLLAMA_URL` và `LOCAL_VOICE_BRIDGE_URL` trỏ tới stub, để backend không bật PhoWhisper;
  - `DEVICE_TOKEN` giả, không có khóa Gemini.

  Script chờ `/health` rồi bật ESP32 giả lập. Nó không bao giờ đọc `backend/.env` hay `backend/data/`, và không đụng tới backend thật đang chạy trên 3000/3443/1883.
- **`esp32-sim.ts`:** đúng giao thức hiện có: WS có token, `hello`, gói `sensor` khoảng 2 giây một lần với RSSI, uptime, mã reset; trả `ack`, `playback_done`, `error`. Có các kịch bản điều khiển được:
  - ACK đúng hạn, ACK chậm, mất ACK, bận;
  - mất kết nối đột ngột (ngừng heartbeat mà không đóng socket) và đóng bình thường;
  - khởi động lại (uptime về 0) hoặc kết nối lại với uptime tăng (không được tính là boot);
  - tràn `millis`, firmware cũ thiếu mã reset;
  - chuỗi cảm biến theo fixture.

  Chạy tay được bằng `npm --prefix backend run sim:esp32`.
- **Đồng hồ cho e2e:** chỉ khi `AIOT_E2E=1` và yêu cầu đến từ localhost, backend mới mở `POST /__test/clock` để tua giờ (cho lịch, luật, cảnh báo). Test kiểm kê route của BM bảo đảm route này không tồn tại khi chạy bình thường.
- **`npm run check`** ở thư mục gốc, chạy tuần tự:
  1. lint (frontend toàn bộ; backend chỉ `src/web/**` và file mới, code cũ nằm trong danh sách bỏ qua)
  2. typecheck (backend và frontend)
  3. unit backend (`node:test` qua `tsx`, gồm các test hiện có trong `backend/test`)
  4. unit frontend (Vitest)
  5. build (frontend ra `backend/public/app/`, rồi `tsc` backend)
  6. `check:public`: bản build không chứa IP LAN, tên tunnel, khóa, token, địa chỉ Ollama, `BEGIN PRIVATE KEY` hay hàm test
  7. e2e Playwright ở 3 project 360, 390, 1440 px

  Worker phải chạy xanh trước khi báo xong. Ronaldo chạy lại sau mỗi lần merge. `backend/scripts/check-backend.cjs` là công cụ chẩn đoán máy thật, không nằm trong `check`.

## 4. Mức 1 (MVP)

Cỡ gói: **M** vừa, **L** lớn; đều vừa một lượt worker. "Được đụng" là danh sách đầy đủ, ngoài danh sách phải hỏi điều phối. Mọi route mới phải khai báo quyền (`@Require(...)` hoặc đánh dấu công khai) và có dòng trong ma trận quyền của BM.

### Đợt 0

#### NB · Nền backend · `claude-ext` · L
- **Mục tiêu:** dựng 3.1, 3.2 (phía server), 3.4, 3.5. Bản build ở `backend/public/app/` được phục vụ tại `/app/`.
- **Được đụng:** `package.json` gốc, `scripts/`, `backend/package.json` và lockfile, `backend/src/main.ts`, `backend/src/network/live.ts`, `backend/src/web/**`, `backend/test/**`, `backend/scripts/e2e-server.mjs`, `backend/.gitignore`, `docs/web/CONTRACTS.md` (phần backend).
- **Việc chính:**
  1. Phục vụ `/app/`: tài sản có hash lưu cache lâu; HTML `no-cache`; `/app/*` trả về `index.html`. CSP riêng cho `/app/` (`script-src 'self'`, không inline).
  2. Cờ `WEB_APP_ROOT=legacy|app` cho `/`, `/dashboard`, `/mobile`, mặc định `legacy`. Giữ nguyên `/sw.js`, manifest ID, `/trust`, `/ca.crt`, icon và mọi alias API.
  3. Exception filter có `code`, `IdempotencyStore`, `DatabaseService`, migration runner + baseline + sao lưu, phong bì live event + cursor, stub các module web, stub middleware bảo mật.
  4. ESP32 giả lập, Ollama giả (intent cố định cho "bật đèn", "tắt đèn", "mấy giờ rồi", "phát nhạc <bài>"), voice bridge giả, `e2e-server.mjs`, đồng hồ e2e.
  5. Root `npm run check` (phần backend), `check:public` bản đầu.
- **Xong khi:**
  - Test hiện có trong `backend/test` vẫn xanh.
  - Test mới: migration nâng cấp DB mẫu từ HEAD và có tệp sao lưu; idempotency (cùng khóa chỉ chạy một lần, lệnh đang chạy trả 409); cursor live (`after`, `reset`); `/app/` phục vụ đúng header.
  - Giả lập: kết nối, gửi mẫu, ACK.
  - Bật `WEB_APP_ROOT=app` rồi quay về `legacy` qua một lần khởi động lại đều đúng.
- **Nghiệm thu SPEC 8:** nền cho mọi ca.

#### NF · Nền frontend · `claude` · L
- **Mục tiêu:** dựng 3.3. Có app khung tại `/app/` (khách xem snapshot công khai, chủ đăng nhập, thấy hai trạng thái kết nối) và bộ e2e chạy ở 3 kích thước.
- **Được đụng:** `frontend/**` (trừ thư mục feature ngoài stub), `docs/web/CONTRACTS.md` (phần frontend).
- **Việc chính:**
  1. Vite build ra `../backend/public/app/` với `base: '/app/'`. ESLint, Vitest, Playwright.
  2. `http.ts`, `live.ts`, `session.ts` (bản tạm), store trạng thái kết nối.
  3. Layout PC và điện thoại, tokens sáng/tối, UI chung (nút, nhãn trạng thái, banner kết nối, bốn trạng thái màn, toast).
  4. Stub `routes.tsx`/`nav.ts` cho 9 feature, stub `src/pwa/`.
  5. E2E: fixture đăng nhập chủ/khách; trước khi NB merge thì dựng `e2e-server` giả theo hợp đồng ở 3.5, sau khi NB merge thì rebase và nối vào bản thật.
- **Xong khi:**
  - Unit: ánh xạ lỗi; vòng đời lệnh (`sending`/`confirmed`/`failed`/`unconfirmed`/`not-sent`); refresh chạy một lần cho nhiều yêu cầu đồng thời; live ưu tiên dữ liệu mới hơn, nối lại, bù bằng cursor, dự phòng HTTP 5 giây.
  - E2E smoke ở 360/390/1440: khách thấy view công khai, chủ đăng nhập, `conn-server` và `conn-device` đổi đúng khi giả lập ngắt; không cuộn ngang; nút ≥ 44 px trên điện thoại (≥ 32 px trên máy tính); axe không có lỗi nghiêm trọng.
- **Nghiệm thu SPEC 8:** nền cho "E2E responsive".

### Đợt 1

#### BM · Phiên web, CSRF/Origin, ma trận quyền · `claude-ext` · L
- **Mục tiêu:** làm toàn bộ SPEC 7 ở Mức 1. Push để cho gói PS.
- **Được đụng:** `backend/src/auth/**`, `backend/src/web/session/**`, `backend/src/web/security/**`, phần xác thực trong `backend/src/network/live.ts`, `backend/test/security/**`, `frontend/src/api/session.ts`, `frontend/src/features/auth/**` (nếu cần), `frontend/e2e/security.spec.ts`, `docs/web/SECURITY.md`.
- **Việc chính:**
  1. **Hợp đồng phiên web riêng:** `POST /api/auth/web/login|refresh|logout`. Refresh token xoay vòng nằm trong cookie `__Secure-aiot_rt`, có `HttpOnly; Secure; SameSite=Strict; Path=/api/auth/web`. Access token 15 phút trả trong thân phản hồi và chỉ giữ trong bộ nhớ. Endpoint token cũ giữ nguyên cho các client hiện có.
  2. **Kiểm Origin/CSRF** cho các endpoint dùng cookie: Origin phải trùng host đang phục vụ (LAN hoặc tunnel). WS `/api/live` chỉ nhận Origin hợp lệ. Kênh `/aiot` của ESP32 giữ xác thực bằng token như cũ.
  3. **Logout:** thu hồi phiên, đóng live, gọi hook gỡ Push (stub cho PS), client xóa dữ liệu riêng khỏi màn hình.
  4. **Giữ nguyên:** bộ giới hạn đăng nhập (5 lỗi theo tên/IP trong 15 phút khóa 5 phút; 20 lỗi theo IP khóa 15 phút; trả 429), chỉ tin địa chỉ chuyển tiếp từ proxy cục bộ đã biết (`TRUST_PROXY`), giới hạn client live, tốc độ gửi lệnh, kích thước payload, độ dài lời nói. Trang thiết lập chủ lần đầu chỉ chạy trên localhost. Role cũ không được tăng quyền.
  5. **Kiểm kê route:** test liệt kê mọi route Nest kèm alias. Route nào thiếu khai báo quyền hoặc thiếu dòng trong ma trận thì test đỏ.
  6. **Ma trận quyền:** route × persona (chưa đăng nhập/khách, `guest`, `member` chỉ có quyền xem, `member` có quyền điều khiển, `admin`, `owner`) với mã trạng thái mong đợi.
- **Xong khi:**
  - Ma trận xanh cho mọi route hiện có và mọi route stub, áp dụng cho cả REST lẫn WS.
  - Snapshot live của khách chỉ có các khóa trong danh sách công khai: không RSSI, uptime, lý do reset, transcript.
  - Refresh đồng thời chỉ xoay token một lần. Dùng lại refresh token cũ thì cả họ token bị thu hồi.
  - Logout làm live đóng và yêu cầu sau đó nhận 401. Origin lạ nhận 403. Giới hạn đăng nhập trả 429 đúng ngưỡng.
  - `check:public` mở rộng: phản hồi cho khách và bản build chứa **0** khóa riêng, token thiết bị hay transcript.
  - E2E: tải lại trang vẫn giữ phiên; logout xóa màn hình.
- **Nghiệm thu SPEC 8:** "Quyền và phiên" (toàn bộ phần tự động).

#### DK · Phòng + điều khiển · `claude` · L
- **Mục tiêu:** SPEC 8 bước (1) phần trạng thái thiết bị và bước (2): màn Phòng, đèn có ACK, nhạc cục bộ, lệnh gõ.
- **Được đụng:** `backend/src/aiot/aiot.gateway.ts`, `backend/src/aiot/devices.service.ts`, `backend/src/aiot/music.ts`, hai handler LED/text trong `backend/src/main.ts`, `backend/src/web/device-control/**`, `backend/src/web/music/**`, migration 0020–0029, `frontend/src/features/room/**`, `frontend/src/features/control/**`, `frontend/e2e/room.spec.ts`, `frontend/e2e/control.spec.ts`.
- **Việc chính:**
  1. **Snapshot cho chủ** thêm `rssiDbm`, `uptimeMs`, `bootAt` (gắn nhãn ước tính), `resetReason`, `sampledAt`. Lưu chẩn đoán cuối và sự kiện boot. Kết nối lại mà uptime tăng thì không tạo boot giả. Xử lý tràn `millis`. Firmware cũ thiếu lý do thì hiện "Không xác định".
  2. **`DeviceControlService`** (đường duy nhất mà REST, lịch và luật dùng để điều khiển): `setLed(deviceId, enabled, { requestId, actor })` chờ ACK, `playTrack(trackId)`, `stopMusic()` (tác dụng lên phiên phát hiện tại), `submitText(text)`.
  3. **Endpoint mới:** `GET /devices/:id/music/tracks`, `POST /devices/:id/music/play`, `POST /devices/:id/music/stop`. LED và text giữ tương thích HTTP cũ và có thêm idempotency.
  4. **UI:**
     - Phòng: hai trạng thái kết nối; "Mẫu cuối lúc…" hoặc "Chưa có mẫu"; chủ thấy chẩn đoán, khách thấy view công khai.
     - Đèn đi qua "Đang gửi" rồi mới đổi sang trạng thái đã xác nhận.
     - Thiết bị bận, offline và hết hạn ACK mỗi trường hợp một thông báo riêng.
     - Ô lệnh hiện câu trả lời và chừa chỗ cho liên kết sang lượt hội thoại (HT điền).
- **Xong khi:**
  - Unit: boot thật, kết nối lại (không phải boot), tràn `millis`, thiếu lý do reset; idempotency của LED và nhạc (bấm hai lần chỉ một lượt phát).
  - E2E giả lập: LED xác nhận khi có ACK; mất ACK hiện "Chưa xác nhận" rồi tra lại trạng thái; bận và offline có thông báo riêng; phát và dừng một bài; lệnh gõ trả lời qua Ollama giả.
  - Test cũ `gateway.test.ts` vẫn xanh.
- **Nghiệm thu SPEC 8:** phần tự động của "LAN không Internet" (đèn, nhạc, lệnh); nền cho "Độ trễ hiển thị".

### Đợt 2

#### HT · Hội thoại SQLite + độ trễ · `codex` · L
- **Được đụng:** `backend/src/aiot/history.ts`, `backend/src/aiot/entities/chat-log.entity.ts`, phần ghi mốc thời gian trong `aiot.gateway.ts`/`aiot.service.ts`, `backend/src/web/conversations/**`, migration 0030–0039, `frontend/src/features/conversations/**`, `frontend/e2e/conversations.spec.ts`.
- **Việc chính:**
  1. **Chat log trên SQLite** khi không có PostgreSQL. Giữ ID, thiết bị, transcript, reply, intent, thời điểm. Thêm nguồn (mic ESP32 hay bàn phím), provider thực tế, kết quả và các mốc thời gian có thể null: ASR, LLM, TTS, tổng, thời điểm gửi audio đầu tiên. Đo theo đúng định nghĩa ở SPEC 6: các khâu chạy song song không cộng cơ học; lệnh gõ không có ASR. Chỉ mục thiết bị + thời gian + ID. Không lưu audio thô.
  2. **AI vẫn nhận đúng cửa sổ ngữ cảnh ngắn như hiện tại.** Có test riêng cho điều này.
  3. **`GET /devices/:id/conversations`:** lọc theo `q`, `intent`, `source`, `from`, `to`; phân trang `cursor`/`limit` (mặc định 30, tối đa 100); thứ tự ổn định theo thời điểm rồi ID. Phát sự kiện `conversation.created`.
  4. **UI Hội thoại:** mới nhất trước; tìm theo chữ, lọc khoảng ngày, intent, nguồn. Lượt cũ thiếu độ trễ hiện "Chưa đo"; ASR của lệnh gõ hiện "Không áp dụng". Điền liên kết từ ô lệnh của DK sang lượt hội thoại.
- **Xong khi:**
  - Unit: phân trang ổn định khi trùng thời điểm; bộ lọc; mốc thời gian; cửa sổ ngữ cảnh.
  - E2E: tạo 10 lượt, khởi động lại backend, tìm đúng lượt đầu bằng từ khóa và intent; lệnh gõ hiện ASR "Không áp dụng".
- **Nghiệm thu SPEC 8:** phần hội thoại của "Dữ liệu, hẹn và phục hồi".

#### MT · Môi trường: biểu đồ + CSV · `antigravity` · M
- **Được đụng:** `backend/src/web/environment/**`, phần truy vấn trong `backend/src/aiot/sensor-monitor.ts` (nếu cần), migration 0040–0049, `frontend/src/features/environment/**`, `frontend/e2e/environment.spec.ts`.
- **Việc chính:**
  - **CSV:** `GET /devices/:id/history.csv?range=24h|7d`, UTF-8 có BOM để Excel đọc đúng tiếng Việt. Mỗi dòng có thời điểm ISO, số mẫu, trung bình/min/max cho cả nhiệt độ lẫn độ ẩm. Độ chia 5 phút (24h) hoặc 30 phút (7d), trung bình có trọng số, giống hệt API lịch sử.
  - **Biểu đồ SVG:** đường trung bình, dải min/max, đường ngưỡng, đơn vị °C và %, khoảng trống khi thiếu mẫu. Có bảng số thay thế. Ghi rõ "24 giờ gần nhất" và "7 ngày gần nhất". Nút CSV xuất đúng khoảng và độ chia đang xem.
- **Xong khi:** với fixture biết trước, unit và e2e cho thấy biểu đồ, bảng số và CSV có cùng số điểm, cùng mốc, cùng min/max/trung bình và cùng khoảng trống.
- **Nghiệm thu SPEC 8:** phần biểu đồ/CSV của "Dữ liệu, hẹn và phục hồi".

### Đợt 3

#### HG · Hẹn giờ + lịch đèn · `claude` · L
- **Được đụng:** `backend/src/aiot/timers.ts` (chỉ bọc lại, giữ `TimerStore` và tệp JSON), `backend/src/web/schedules/**`, migration 0050–0059, `frontend/src/features/schedules/**`, `frontend/e2e/schedules.spec.ts`.
- **Việc chính:**
  - **Timer:** `GET/POST /devices/:id/timers` và `DELETE /devices/:id/timers/:timerId` dựa trên `TimerStore` hiện có, giữ chính sách bù của timer nhắc việc.
  - **Lịch đèn:** `GET/POST/PATCH/DELETE /devices/:id/schedules` lưu trên SQLite: giờ địa phương, `Asia/Ho_Chi_Minh`, ngày lặp trong tuần, hành động, bật/tắt, phiên bản (sửa sai phiên bản trả 409), lần chạy kế, kết quả lần gần nhất.
  - **Bộ thực thi trong NestJS:** chạy cả khi mọi tab đã đóng.
    - Khóa duy nhất theo lịch + lần kích hoạt, nên không bao giờ chạy hai lần.
    - Sau khi khởi động lại: khôi phục lịch; lần đã quá hạn ghi "Bỏ lỡ".
    - Bật/tắt đèn đi qua `DeviceControlService`. ESP32 offline thì ghi thất bại và không phát lại khi board trở lại.
    - Tiến trình dừng giữa gửi lệnh và nhận ACK thì ghi "Chưa xác nhận" và đối chiếu trạng thái đèn khi có thể.
  - **UI:** trước khi lưu hiện hành động, múi giờ và lần chạy kế. Hiện kết quả thực thi hoặc lý do bỏ lỡ. Đặt và hủy hẹn đếm ngược.
- **Xong khi:**
  - Unit: tính lần chạy kế (lặp theo thứ, qua nửa đêm, cuối tuần); khóa duy nhất; khôi phục sau khởi động lại.
  - E2E dùng đồng hồ e2e:
    - lịch chạy khi đã đóng tab;
    - khởi động lại trước giờ thì chỉ ghi một lần chạy và trạng thái cuối đúng;
    - ESP32 giả lập offline lúc đến hạn thì ghi rõ thất bại hoặc bỏ lỡ;
    - tạo và hủy hẹn.
- **Nghiệm thu SPEC 8:** phần hẹn của "Dữ liệu, hẹn và phục hồi"; lịch đèn trong "LAN không Internet".

#### PW · PWA, chuyển URL, ngoại tuyến · `claude` · M
- **Được đụng:** `frontend/src/pwa/**`, `backend/src/network/pwa.ts`, phần phục vụ `/sw.js` và manifest trong `main.ts` (chỉ khối này), `frontend/e2e/pwa.spec.ts`, `docs/web/OPERATIONS.md` (phần PWA, LAN, tunnel).
- **Việc chính:**
  - **Service worker:** khi `WEB_APP_ROOT=app`, `/sw.js` phục vụ bản mới. SW chỉ cache vỏ ứng dụng và tài sản công khai, có phiên bản cache theo bản build. HTML kiểm tra cập nhật và hiện "Có bản mới" để tải lại. API, hội thoại, CSV, token và phản hồi điều khiển không bao giờ vào cache.
  - **Manifest:** giữ ID, `start_url: /dashboard` và icon.
  - **Ngoại tuyến:** đã cài PWA mà không tới được backend thì vẫn mở được vỏ, hiện "Mất kết nối máy chủ" và thời điểm dữ liệu cuối nếu còn trong bộ nhớ, khóa điều khiển. Lệnh chưa gửi hiện "Chưa gửi" và không tự phát lại.
  - **Chuyển URL:** cờ `WEB_APP_ROOT` cho `/`, `/dashboard`, `/mobile`. Quay lui về HTML cũ chỉ cần sửa cờ rồi khởi động lại một lần, có test.
  - **Origin riêng:** phiên và PWA của origin LAN và origin tunnel tách biệt, test bằng hai host khác nhau qua proxy giả lập có `X-Forwarded-Proto: https`.
- **Xong khi:**
  - E2E: SW không cache phản hồi `/api/*` (kiểm Cache Storage); trình duyệt mới chưa có cache vẫn mở được trang khi mọi host ngoài localhost bị chặn (0 yêu cầu ra ngoài); ngắt backend thì vỏ vẫn mở và điều khiển bị khóa; đổi mạng hoặc khôi phục tab không gửi trùng lệnh; quay lui `legacy` rồi chuyển lại `app` đều đúng.
- **Nghiệm thu SPEC 8:** phần tự động của "Tunnel và PWA" và "LAN không Internet" (không tải tài sản ngoài).

### Đợt 4

#### G1 · Cổng nghiệm thu Mức 1 · `codex` · M
- **Được đụng:** `frontend/e2e/acceptance/**`, `frontend/src/features/latency/**` (chế độ đo), `docs/web/ACCEPTANCE-M1.md`. Được sửa lỗi nhỏ (dưới 20 dòng mỗi lỗi) ở bất kỳ đâu, liệt kê từng lỗi. Lỗi lớn hơn thì báo điều phối.
- **Việc chính:**
  1. **E2E nghiệm thu ở 360/390/1440:**
     - luồng khách → đăng nhập → LED → hội thoại → biểu đồ/CSV → tạo và hủy hẹn → đăng xuất;
     - không cuộn ngang, chữ tiếng Việt đúng;
     - không che nút khi bàn phím mở (giả lập bằng cách thu chiều cao viewport);
     - chụp màn hình từng kích thước, ghi phiên bản Chromium.
  2. **Chế độ đo độ trễ `/app/?do-tre=1`:** backend gắn thời điểm nhận mẫu hoặc nhận ACK vào sự kiện live, UI ghi lúc vẽ xong. Sau 30 sự kiện, trang hiện p50/p95, thời gian lệnh → ACK và số lần timeout. Chạy tự động trên localhost với giả lập để đạt p95 ≤ 1,5 giây. Chủ dùng lại chế độ này cho đường tunnel (mục 9).
  3. **Phát hiện offline:** giả lập ngừng heartbeat, đo từ lúc backend kết luận offline tới lúc UI hiện, phải trong ngưỡng live. Ghi kèm thời gian gateway cần để phát hiện theo cấu hình heartbeat.
  4. **Chạy lại toàn bộ phần tự động** của "Quyền và phiên" và "Dữ liệu, hẹn và phục hồi".
  5. **Đặt `WEB_APP_ROOT=app` làm mặc định** khi mọi ca xanh. Hai HTML cũ vẫn giữ trong repo.
- **Xong khi:** `npm run check` xanh; `ACCEPTANCE-M1.md` có bằng chứng cho từng ca, phần còn lại thuộc checklist của chủ.

## 5. Mức 2 (mỗi đợt dùng được độc lập)

#### CB · Cảnh báo trong app · `antigravity` · M · đợt 4, merge sau G1
- **Được đụng:** `backend/src/aiot/sensor-monitor.ts` (thêm listener, giữ nguyên hold/hysteresis), phần phát sự kiện offline trong `aiot.gateway.ts`, `backend/src/web/alerts/**`, migration 0060–0069, `frontend/src/features/alerts/**`, `frontend/e2e/alerts.spec.ts`.
- **Việc chính:**
  - **Lưu sự kiện cảnh báo:** mở/đóng, giá trị, ngưỡng, trạng thái gửi. Ngưỡng mặc định giữ như mã hiện tại: 16–33 °C, 30–85 %RH, giữ 60 giây, biên phục hồi 0,5 °C và 2 điểm %RH. Mỗi lần đổi trạng thái phát đúng một sự kiện; sau phục hồi được kích hoạt lại.
  - **Sự kiện offline** lấy theo kết luận của gateway, không theo việc đóng tab web.
  - **API:** `GET /devices/:id/alerts?cursor=`. Nhập `alert-settings.json` cũ đúng một lần và dùng chung bộ kiểm tra hiện có.
  - **`NotificationService.notify()`:** bản này chỉ ghi vào hộp cảnh báo trong app; PS mở rộng thêm Push.
  - **UI:** cảnh báo đang xảy ra, đã phục hồi, lịch sử.
- **Xong khi:** e2e với chuỗi cảm biến giả lập: ngoài ngưỡng đủ lâu tạo đúng một cảnh báo; phục hồi rồi vượt lại tạo sự kiện mới; tách mạng ESP32 sinh đúng một sự kiện offline; tab đang mở nhận cảnh báo qua live khi chặn mọi host ngoài.
- **Nghiệm thu SPEC 8:** phần cảnh báo của "Mức 2".

#### PS · Web Push · `claude-ext` · L
- **Được đụng:** `backend/src/web/push/**`, migration 0070–0079, `backend/test/support/stubs/push-service.ts`, hook logout của BM (điền phần thân), `frontend/src/features/push/**`, phần `push`/`notificationclick` trong `frontend/src/pwa/**`, `frontend/e2e/push.spec.ts`, `docs/web/OPERATIONS.md` (phần Push).
- **Việc chính:**
  1. **Khóa VAPID:** tạo một lần, lưu phía server trong thư mục dữ liệu với quyền đọc hạn chế. `GET /push/public-key` chỉ trả khóa công khai.
  2. **Đăng ký:** `POST /push/subscriptions` từ nút "Bật thông báo"; `DELETE /push/subscriptions/:id` chỉ tác động đăng ký của phiên hoặc chủ tương ứng. Lưu chủ sở hữu, origin, endpoint duy nhất, khóa, ngày tạo, lần gửi thành công, trạng thái. API không bao giờ trả danh sách endpoint hay khóa.
  3. **Kiểm endpoint:**
     - chỉ HTTPS tới danh sách dịch vụ push được hỗ trợ (FCM, Mozilla, Windows, Apple);
     - phân giải DNS rồi chặn IP nội bộ, loopback, link-local;
     - không theo chuyển hướng.

     Khi `AIOT_E2E=1` mới cho phép thêm dịch vụ push giả trên localhost.
  4. **Gửi:** `NotificationService.notify()` thử Push nếu có đăng ký. Đăng ký nhận 404/410 thì dọn. Nội dung trên màn hình khóa mặc định chỉ là "Có cảnh báo phòng". Log vận hành không ghi endpoint.
  5. **UI và tài liệu:** quyền Push từng điện thoại; hướng dẫn iPhone/iPad thêm PWA vào Màn hình chính rồi bấm "Bật thông báo"; bị từ chối hoặc nền tảng không hỗ trợ thì vẫn còn hộp cảnh báo trong app. Logout gỡ đăng ký của trình duyệt đó.
- **Xong khi:**
  - Unit: bộ kiểm endpoint (http, IP nội bộ, host lạ, chuyển hướng đều bị chặn); dọn khi nhận 410.
  - Ma trận quyền: khách bị chặn mọi route Push; chủ này không xóa được đăng ký của chủ khác.
  - E2E với dịch vụ push giả: cảnh báo tạo đúng một yêu cầu push đã mã hóa đúng chuẩn; SW hiện thông báo khi nhận sự kiện push tổng hợp; logout gỡ đăng ký.
- **Nghiệm thu SPEC 8:** phần Push của "Mức 2" (phần điện thoại thật nằm ở mục 9).

#### LU · Luật nếu–thì · `claude` · L
- **Được đụng:** `backend/src/web/rules/**`, migration 0080–0089, `frontend/src/features/rules/**`, `frontend/e2e/rules.spec.ts`.
- **Việc chính:**
  - **Mỗi luật một điều kiện → một hành động.**
    - Điều kiện: cảm biến (toán tử, ngưỡng, thời gian giữ), mốc giờ, chuyển online/offline.
    - Hành động: đèn (qua `DeviceControlService`), nói (qua gateway), thông báo (qua `NotificationService`).
  - **Cấu hình:** chỉ nhận loại và tham số đã khai báo (zod). Giới hạn số luật.
  - **Kích hoạt:** chỉ khi điều kiện chuyển sang đúng; có thời gian chờ và giới hạn tần suất. Sự kiện do chính luật tạo ra không kích hoạt lại luật. Mỗi lần chạy có khóa duy nhất. Kết quả ghi thành công, lỗi hoặc bỏ qua kèm lý do, và cho biết đèn có xác nhận hay không.
  - **API:** `GET/POST/PATCH/DELETE /devices/:id/rules`.
  - **UI:** ba bước Chọn điều kiện → Chọn hành động → Xem trước, kèm dòng kết quả. Ví dụ mẫu: bật đèn khi độ ẩm vượt ngưỡng đủ lâu.
- **Xong khi:** unit và e2e (đồng hồ e2e, chuỗi cảm biến giả lập) phủ đủ 3 loại điều kiện × 3 loại hành động; ghi được thành công, lỗi, bỏ qua; không tự lặp; tôn trọng thời gian chờ.
- **Nghiệm thu SPEC 8:** phần luật của "Mức 2".

#### AI · Giám sát AI + cài đặt trợ lý · `codex` · M
- **Được đụng:** `backend/src/web/system/**`, `backend/src/web/assistant-settings/**`, phần chụp cấu hình lúc bắt đầu lượt trong `aiot.service.ts`/`aiot.gateway.ts`, migration 0090–0099, `frontend/src/features/system/**`, `frontend/e2e/system.spec.ts`.
- **Việc chính:**
  - **`GET /system/metrics`:**
    - CPU/RAM có đơn vị, ghi rõ là của máy hay của tiến trình;
    - GPU (tải, VRAM) nếu đo được qua `nvidia-smi`, nếu không thì hiện "Không có số liệu GPU";
    - probe Ollama (dịch vụ trả lời, model có sẵn) và bridge, có timeout và cache khoảng 5 giây, không chạy suy luận chỉ để vẽ dashboard;
    - thời gian ASR, LLM, TTS của lượt gần nhất ("Không đo riêng" khi dùng Gemini hoặc xử lý bằng luật).
  - **`GET/PATCH /assistant/settings`:** có phiên bản. Gồm tên gọi để đánh thức, giọng, Qwen/Gemini, lựa chọn dự phòng (dự phòng sang đám mây chỉ khi chủ bật), ngưỡng. Khóa Gemini chỉ ở phía server. Lượt đang chạy dùng cấu hình đã chụp lúc bắt đầu. Provider thực tế và lý do khi Gemini không dùng được phải hiện rõ.
- **Xong khi:** e2e: tắt lần lượt Ollama giả và bridge giả thì màn Hệ thống báo đúng dịch vụ lỗi trong ≤ 15 giây, LED và cảm biến vẫn dùng được; đổi cài đặt, khởi động lại thì lượt kế tiếp áp dụng cấu hình đã lưu; thiếu khóa, thiếu GPU, thiếu giọng đều có trạng thái giải thích được.
- **Nghiệm thu SPEC 8:** "AI và cài đặt" (phần tự động).

## 6. Gói cuối

#### QA · QA tổng thể, vận hành, checklist chủ · `claude` · L · đợt 7, chạy một mình
- **Được đụng:** `frontend/e2e/acceptance/**`, `docs/web/**`, `README.md` (mục web app), phần hướng dẫn trong `KHOI-DONG-THU-CONG.md`. Được sửa lỗi nhỏ như G1. Sửa phần bảo mật phải kèm test trong ma trận.
- **Việc chính:**
  1. Chạy lại toàn bộ `npm run check` và mọi ca tự động của SPEC 8 cho cả Mức 1 lẫn Mức 2, ở 360/390/1440.
  2. **Rà bảo mật cuối:** kiểm kê route, ma trận quyền, `check:public`, phản hồi cho khách, nhật ký vận hành không có token, endpoint Push hay nội dung hội thoại.
  3. **Thử nhanh với model thật**, một lần, khi không có worker nào khác chạy: backend thật + Ollama + PhoWhisper + ESP32 giả lập, gõ một lệnh và gửi một đoạn audio mẫu qua giả lập. Ghi RAM đỉnh và thời gian từng khâu.
  4. **`docs/web/OPERATIONS.md` hoàn chỉnh**, viết bằng lời thường:
     - chạy LAN không Internet (chuẩn bị model, nhạc, giọng Microsoft An; cài CA qua `/trust`);
     - tunnel cố định và tunnel tạm (tại sao chỉ dùng tên cố định để cài PWA và Push);
     - cài PWA trên Android và iPhone; bật Push;
     - quay lui về HTML cũ;
     - xử lý "Mất kết nối máy chủ", "Chưa gửi", "Chưa xác nhận".
  5. Viết checklist ở mục 9 thành `docs/web/CHECKLIST-CHU.md`, mỗi bước ghi rõ cần gửi lại ảnh gì. Tổng hợp `docs/web/ACCEPTANCE.md`.
- **Xong khi:** mọi ca SPEC 8 có bằng chứng tự động hoặc nằm trong checklist của chủ; `npm run check` xanh.

## 7. Truy vết SPEC 8

| Ca nghiệm thu | Tự động (gói, test) | Phần còn lại cho chủ (mục 9) |
|---|---|---|
| LAN không Internet | DK, HG, PW, G1: trình duyệt mới, chặn host ngoài, đăng nhập, live, LED có ACK, phát/dừng bài, lệnh gõ, lịch chạy khi đóng tab | Bước 2: điện thoại thật, ngắt WAN, câu tiếng Việt qua micro, ghi chữ, kết quả Qwen, đường TTS |
| Tunnel và PWA | PW: tách origin, SW, cài được, vỏ ngoại tuyến | Bước 3: mạng di động, tunnel cố định, cài và mở từ icon, ngắt tunnel mà LAN vẫn chạy |
| Độ trễ hiển thị | G1: chế độ đo, p95 LAN trên giả lập, lệnh → ACK, timeout, phát hiện offline | Bước 4: đo 30 sự kiện qua tunnel, rút nguồn ESP32 thật |
| Dữ liệu, hẹn và phục hồi | MT, HT, HG, G1 (toàn bộ) | (không có) |
| Quyền và phiên | BM, G1, QA (toàn bộ) | (không có) |
| E2E responsive | NF, G1: 3 kích thước, bàn phím, không gửi trùng lệnh | Bước 2: một lần thử điện thoại thật |
| Mức 2 | CB, PS, LU: cảnh báo một lần, offline, LAN không WAN, 3 × 3 luật | Bước 6: Push trên điện thoại thật khi app ở nền |
| AI và cài đặt | AI: stub lỗi ≤ 15 giây, cài đặt còn sau khởi động lại | Bước 7 (tùy chọn): tắt Ollama thật |

## 8. Vận hành cho điều phối và rủi ro

### 8.1 Điều phối

- **Mẫu spec gửi worker:**
  > Gói `<mã>` của AIoT web app. Đọc `docs/web/CONTRACTS.md` và mục `<mã>` trong `docs/web/PLAN.md`. Làm trên nhánh `web/<mã>` tách từ `feature/web-app` mới nhất. Chỉ sửa file trong "Được đụng"; không thêm dependency; không đụng firmware, `backend/.env`, `backend/data/`. Không chạy Ollama hay PhoWhisper thật; e2e dùng `e2e-server` với cổng ngẫu nhiên. Trước khi báo xong: rebase lên `feature/web-app`, chạy `npm run check` cho xanh. Báo kèm danh sách test đã thêm, ca SPEC 8 đã đạt và ảnh chụp ở 390 px. Bạn sở hữu nhánh tới khi được merge: sửa phần lỗi hoặc phần được yêu cầu rồi báo lại.
- **Merge:** gói xong thì merge, sau đó chạy `npm run check` trên `feature/web-app`. NB merge trước NF. Gói Mức 2 chỉ merge sau G1.
- **Remote:** không push lên `khaiho150405-pixel/IOT_BackEnd` khi chủ chưa đồng ý, vì remote này dùng chung với bạn cùng nhóm.
- **Đổi file dùng chung, đổi quyền hoặc thêm dependency:** gửi điều phối. Mỗi lúc chỉ một worker sửa một file dùng chung. Đổi quyền luôn kèm dòng ma trận và test.
- **Giới hạn sửa:** mỗi gói tối đa 2 vòng sửa. Quá 2 vòng thì điều phối xem lại.

### 8.2 Rủi ro và cách giảm

| Rủi ro | Cách giảm |
|---|---|
| Lộ quyền qua REST, alias cũ hoặc WS | Gói BM với `claude-ext`. Test kiểm kê route buộc mọi route có khai báo quyền và có dòng ma trận. Snapshot khách kiểm theo danh sách khóa công khai. Quét `check:public` và phản hồi cho khách. |
| Cookie refresh bị lạm dụng (CSRF), hoặc phiên LAN/tunnel lẫn nhau | Cookie `Path=/api/auth/web`, `SameSite=Strict`, kiểm Origin. Các API khác dùng access token trong bộ nhớ nên không bị CSRF. Origin khác nhau nên cookie tự tách. |
| Endpoint Push bị dùng để gọi vào mạng nội bộ (SSRF) | Danh sách dịch vụ được phép, kiểm IP sau phân giải DNS, không theo chuyển hướng, test riêng trong PS. |
| Migration làm hỏng `aiot.sqlite` đang dùng | Baseline khớp schema `synchronize` hiện tại, sao lưu trước nâng cấp, test trên DB mẫu từ HEAD. Worker không bao giờ mở `backend/data/`. |
| Hai gói cùng sửa `aiot.gateway.ts` | DK → HT → CB → AI chạy tuần tự, không bao giờ cùng đợt. `DeviceControlService` làm đường điều khiển duy nhất. |
| Xung đột migration và module khi chạy song song | Khoảng số migration riêng mỗi gói. Stub module và route tạo sẵn. Không sửa `main.ts` hay `index.ts`. |
| Hết RAM (16 GB) | Worker chỉ dùng stub và giả lập; tối đa 2 worker; QA chạy một mình khi thử model thật. Cổng ngẫu nhiên để không đụng backend thật của chủ. |
| Lệnh bị gửi hai lần khi đổi mạng hoặc bấm hai lần | `Idempotency-Key` dùng chung; client không tự phát lại; có test ở NF, DK, PW, G1. |
| Lịch chạy trùng hoặc lệch giờ | Khóa duy nhất mỗi lần kích hoạt; múi giờ `Asia/Ho_Chi_Minh`; đồng hồ e2e; test qua nửa đêm và sau khởi động lại. |
| Service worker cache nhầm dữ liệu riêng hoặc giữ bản cũ | Chỉ cache vỏ và tài sản công khai; phiên bản cache theo build; test kiểm Cache Storage; có thông báo "Có bản mới". |
| Hai trang cũ bị hỏng trong lúc chuyển | Giữ thân lỗi cũ, alias và endpoint token cũ; cờ `WEB_APP_ROOT` có test quay lui; chỉ xóa HTML cũ sau buổi demo thật. |
| Đổi giao thức ESP32 làm board thật không chạy | Không sửa firmware; giả lập theo đúng giao thức hiện có; `gateway.test.ts` cũ phải xanh. |
| Độ trễ tunnel và Push trên iOS không kiểm được bằng máy | Chế độ đo trong app để chủ đo nhanh; hướng dẫn iOS; hộp cảnh báo trong app luôn hoạt động. |
| PostgreSQL không có trên máy để test | Giữ đường `synchronize` cho PostgreSQL, chỉ test schema; ghi rõ trong `CONTRACTS.md`. |
| Worker khởi động tốn quota | Worker chỉ đọc `CONTRACTS.md` và mục gói của mình. Chạy `check` trên máy trước khi báo xong để bớt vòng sửa. |

## 9. Checklist cho chủ (phần cứng thật, làm một lần)

Mỗi bước gửi lại cho Ronaldo một ảnh chụp hoặc một dòng kết quả. Bot làm mọi thứ khác, kể cả tài liệu `docs/web/OPERATIONS.md` để tra khi cần.

**Chuẩn bị (một lần):** máy demo đã có model Qwen trong Ollama và PhoWhisper, bài nhạc trong `backend/music`, giọng Microsoft An. Điện thoại đã cài CA qua `/trust`. Board chạy firmware hiện tại, không cần nạp lại. Khởi động bằng `Khoi-dong-AIoT.bat` như thường lệ.

**Sau G1 (Mức 1):**

1. **Quay lui thử:** đặt `WEB_APP_ROOT=legacy` trong `backend/.env`, khởi động lại, xem dashboard cũ mở được. Đặt lại `app` rồi khởi động lại.
2. **LAN không Internet:** ngắt WAN, tắt dữ liệu di động, điện thoại ở Wi-Fi/hotspot.
   - Mở `https://aiot.local:3443` bằng tab ẩn danh, đăng nhập.
   - Bật/tắt đèn (thấy "Đã xác nhận"), phát rồi dừng một bài, gõ "bật đèn".
   - Đặt lịch bật đèn 2 phút sau, đóng tab, xem đèn đổi.
   - Nói một câu tiếng Việt vào micro ("trợ lý, tắt đèn"), mở Hội thoại và Hệ thống, chụp lượt đó (chữ nghe được, kết quả Qwen, đường TTS).
   - Thử mở bàn phím ở ô lệnh, nút gửi không bị che.
3. **Tunnel + PWA:** tắt Wi-Fi điện thoại, dùng dữ liệu di động.
   - Mở URL tunnel cố định, đăng nhập, bật/tắt đèn thấy ACK.
   - Thêm vào Màn hình chính, mở lại từ icon.
   - Tắt tunnel, bật lại Wi-Fi: điều khiển qua LAN vẫn chạy.
4. **Đo độ trễ:**
   - Mở `<URL tunnel>/app/?do-tre=1`, để 30 sự kiện chạy xong, chụp bảng p95.
   - Rút nguồn ESP32, chụp lúc app báo offline, rồi cắm lại.

**Sau PS (Mức 2):**

5. **Cảnh báo:** trong app đặt tạm ngưỡng nhiệt thấp hơn nhiệt độ phòng, chờ quá thời gian giữ, xem một cảnh báo hiện ra rồi trả ngưỡng về cũ.
6. **Push:** trên PWA mở từ icon (origin tunnel), bấm "Bật thông báo" và cho phép. Khóa máy, lặp lại bước 5, chụp thông báo trên màn hình khóa.
7. **(Tùy chọn, sau AI)** Tắt Ollama, xem màn Hệ thống báo lỗi trong 15 giây mà đèn vẫn bật/tắt được. Bật lại Ollama.

Sau một buổi demo thật và bước 1 thành công, Ronaldo giao một việc nhỏ để xóa `dashboard.html` và `mobile.html` (theo SPEC 2).


---
Trạng thái: ĐÃ DUYỆT. Ronaldo duyệt thay chủ ngày 2026-12-02.
