# Nghiệm thu web app (gói QA)

Bằng chứng cho từng ca SPEC 8, Mức 1 và Mức 2. Phần không tự động được nằm trong `docs/web/CHECKLIST-CHU.md` (bước nêu ở cột cuối). Chi tiết Mức 1 (luồng nghiệm thu, cách đo độ trễ và offline): `docs/web/ACCEPTANCE-M1.md`.

Mọi kiểm thử tự động chạy trên laptop phát triển với backend giả lập (`backend/scripts/e2e-server.mjs`: cổng ngẫu nhiên, ESP32 giả lập theo đúng giao thức firmware, Ollama và voice bridge giả). Không có board, điện thoại, model hay tunnel thật.

## UI mới v2, nghiệm thu cuối (gói LG3): `npm run check:full` trọn bộ (2026-12-03): mọi bước xanh trừ 1 lỗi test e2e, đã sửa và chạy lại: XANH

Nhánh `web/lg3` (từ `feature/web-app` e25bac2 + LG3: Nhật ký Việt hoá chi tiết/intent, CSV cùng nhãn; xem `docs/web/progress/LG3.md`), thư mục `wt-aiot/web-lg2`. Một lần chạy trọn bộ, không bị ngắt vì RAM, không có worker khác (chỉ demo của Dev chạy nhẹ ở 3200/3543), dưới khóa `.e2e.lock` (`AIOT_E2E_LOCK`), Playwright một worker. Bắt đầu 17:13:01, xong 17:40:29 (giờ Việt Nam; 27 phút 28 giây).

| Bước | Kết quả | Thời gian |
|---|---|---|
| lint backend, lint frontend | Xanh | 12,8 s, 16,8 s |
| typecheck backend, typecheck frontend | Xanh | 21,7 s, 22,3 s |
| unit backend | 236/236 | 86,0 s |
| unit frontend | 178/178 (22 tệp) | 36,7 s |
| build frontend, build backend | Xanh | 26,4 s, 23,3 s |
| check:public | Xanh | 0,3 s |
| e2e backend | 4/4 | 189,6 s |
| e2e frontend 360/390/1440 (78 ca mỗi kích thước, 234 lượt) | **202 đạt, 30 bỏ qua có chủ ý, 2 hỏng** | 1208,5 s (20,1 phút) |

Theo kích thước: 360: 63 đạt, 15 bỏ qua, 0 hỏng; 390: 77 đạt, 0 bỏ qua, 1 hỏng; 1440: 62 đạt, 15 bỏ qua, 1 hỏng. Bỏ qua có chủ ý: như lần trước (các ca chỉ chạy ở 390: đo độ trễ, offline, demo, `layout.spec.ts`, phần bố cục của `room.spec.ts`).

**Ca hỏng: `logs.spec.ts` "chủ: ba tab có dòng, … theo dõi trực tiếp …" ở 390 và 1440: lỗi test, đã sửa (2 dòng + chú thích).** Các project chạy nối nhau trên cùng một backend e2e; `rules.spec.ts`/`schedules.spec.ts` của project 360 dời đồng hồ e2e, để lại một dòng "Hết cảnh báo: ESP32 mất kết nối…" mang giờ tương lai (21:00:03 05/01). Ở 390/1440 dòng đó đứng đầu tab Thao tác và trở thành khóa theo dõi, nên lệnh đèn "bây giờ" không bao giờ "mới hơn" và không hiện dấu "Mới". Ở 360 `logs.spec.ts` chạy trước `rules.spec.ts` nên đạt. Sửa: bước theo dõi trực tiếp lọc nguồn "web" (dòng audit ghi bằng giờ thật) trước khi bật theo dõi. Không phải lỗi mã: giờ tương lai chỉ có với đồng hồ giả của e2e (ghi chú cho Dev: nếu đồng hồ máy chủ từng chạy nhanh, một dòng giờ tương lai cũng làm "Theo dõi trực tiếp" đứng cho tới giờ đó).

**Chạy lại sau khi sửa** (`logs.spec.ts` + `rules.spec.ts` + `schedules.spec.ts` ở 360/390/1440, đúng thứ tự gây lỗi, 17:53–17:56, 3,1 phút): **36/36 đạt** (mỗi kích thước 12/12). Các spec khác không đổi so với lượt trọn bộ ở trên (đã đạt ở cả ba kích thước).

Test mới của LG3: unit backend `logs.test.ts` "labels (LG3)", "CSV (LG3)"; unit frontend `labels.test.ts` +3 (intent, chi tiết tiếng Anh, đối chiếu bảng với backend); e2e `logs.spec.ts` "bố cục": lệnh đèn mất ACK + lệnh gõ "bật đèn giúp mình", màn hình và CSV có "ESP32 không xác nhận lệnh đèn (quá thời gian)" và "→ Bật đèn", không có "acknowledgement", " -> " (đạt ở 360/390/1440).

## UI mới v2, lần trước: `npm run check:full` (2026-12-03): lần trọn bộ ĐỎ vì một lỗi mã ở Nhật ký (LG), đã sửa và chạy lại phần liên quan: XANH

`feature/web-app` = 7798074 (UI-A, B1, B1b, B2, B3, B4, LG), kiểm trên nhánh `web/final`. Một lần chạy trọn bộ, không bị ngắt vì RAM, máy không có worker khác, dưới khóa `.e2e.lock`, Playwright một worker, Chromium 159.0.8154.6. Bắt đầu 15:04:11, xong 15:30:16 (giờ Việt Nam; 26 phút 5 giây).

| Bước | Kết quả | Thời gian |
|---|---|---|
| lint backend, lint frontend | Xanh | 13,8 s, 19,1 s |
| typecheck backend, typecheck frontend | Xanh | 20,6 s, 22,0 s |
| unit backend | 231/231 | 89,3 s |
| unit frontend | 170/170 (21 tệp) | 36,2 s |
| build frontend, build backend | Xanh | 24,3 s, 23,9 s |
| check:public | Xanh | 0,3 s |
| e2e backend | 4/4 | 171,9 s |
| e2e frontend 360/390/1440 (76 ca mỗi kích thước, 228 lượt) | **192 đạt, 30 bỏ qua có chủ ý, 6 hỏng** | 1140,2 s (19,0 phút) |

Theo kích thước: 360: 59 đạt, 15 bỏ qua, 2 hỏng; 390: 74 đạt, 2 hỏng; 1440: 59 đạt, 15 bỏ qua, 2 hỏng. Bỏ qua có chủ ý: các ca chỉ chạy ở 390 (đo độ trễ, offline, demo, `layout.spec.ts`, phần bố cục của `room.spec.ts`; phần 1280 × 800 của hai spec này chạy trong project 390). Hai ca hỏng, mỗi ca ở cả ba kích thước:

1. **`room.spec.ts` "khởi động lại thật đổi lý do và lần khởi động…": lỗi test, đã sửa.** `sim.reset` giữ lý do khởi động lần trước; `logs.spec.ts` (chạy trước) đã khởi động lại ESP32 giả với lý do 9 (brownout), nên bước chờ "brownout" qua ngay trước khi lần khởi động lại của chính ca này tới, và giờ khởi động được ghi là giờ cũ (15:14 so với 15:15). Sửa (4 dòng): khởi động lại với lý do 1 và chờ hết "brownout" trước, rồi mới khởi động lại với lý do 9.
2. **`logs.spec.ts` "chủ: ba tab có dòng, lọc…, tìm…": một lỗi test (đã sửa) và một LỖI MÃ (chưa sửa, báo Dev).**
   - Lỗi test (3 dòng): tìm "tắt đèn" khớp cả phần chi tiết (backend tìm trong message, detail, actor, action, ...), nên dòng "Gửi câu cho trợ lý" có câu "tắt đèn" (do `control.spec.ts` gõ, chạy trước) hợp lệ nhưng test chỉ đọc dòng tiêu đề. Sửa: kiểm cả nội dung dòng (gồm "Chi tiết").
   - **Lỗi mã (gói LG), đã sửa, `backend/src/web/logs/sources.ts` `lowerFunction()`:** hàm SQLite `aiot_lower` được đăng ký một lần cho mỗi kết nối sql.js và ghi nhớ bằng `WeakSet`, nhưng `Database.export()` của sql.js (TypeORM `autoSave` gọi sau mỗi lần ghi) đóng rồi mở lại cơ sở dữ liệu nên mất hàm tự định nghĩa. Từ lần ghi đầu tiên sau khi đăng ký, mọi lần tìm theo chữ (`q`) ở tab Thao tác/Thiết bị trả 500 cho tới khi khởi động lại backend; unit test dùng DB trong bộ nhớ (không `export`) nên không thấy. Log backend e2e: `[Web] Unhandled error: QueryFailedError: no such function: aiot_lower … at readSource (src/web/logs/sources.ts:221)`; màn hình: "Không tải được nhật ký · Internal server error". Tái hiện riêng: `new SQL.Database()`, `create_function('aiot_lower', …)`, `export()`, rồi `SELECT aiot_lower('x')` → "no such function". Hướng sửa gợi ý: đăng ký lại hàm trước mỗi truy vấn tìm (bỏ bộ nhớ `WeakSet`, `create_function` rẻ), hoặc đăng ký lại sau mỗi lần lưu; thêm unit test có `export()` giữa hai lần tìm.

**Chạy lại sau khi sửa hai lỗi test** (`control.spec.ts` + `logs.spec.ts` + `room.spec.ts`, đúng thứ tự như lượt đầy đủ, 360/390/1440, 3,5 phút): 57 đạt, 10 bỏ qua có chủ ý, 2 hỏng. `room.spec.ts` đạt ở cả ba kích thước; `logs.spec.ts` đạt ở 360 và hỏng ở 390, 1440 đúng do lỗi mã trên (tìm "tắt đèn" trả 500). 

**Sửa lỗi mã Nhật ký** (theo điều phối, trên `web/final`): `lowerFunction()` không còn nhớ "đã đăng ký" bằng `WeakSet`; `aiot_lower` được đăng ký lại (`create_function` thay hàm cũ, không rò) trước mỗi truy vấn tìm theo chữ, và nếu một lần ghi của yêu cầu khác (`autoSave` → `export()`) chen vào giữa lúc đăng ký và lúc chạy SQL thì truy vấn được chạy lại đúng một lần sau khi đăng ký lại (chỉ với lỗi "no such function: aiot_lower"). Unit mới `backend/test/web/logs.test.ts` "search keeps working after sql.js export()": DB sql.js thật, tìm "mưa phùn" khớp "TRỜI MƯA PHÙN" (chữ hoa có dấu), `export()`, tìm lại vẫn ra (trước khi sửa: "no such function: aiot_lower").

**Chạy lại sau khi sửa (2026-12-03):**

| Bước | Kết quả |
|---|---|
| typecheck backend, lint backend | Xanh |
| unit backend | 232/232 (thêm 1) |
| e2e `logs.spec.ts` 360/390/1440 | 9/9 đạt (53,8 s) |
| e2e `control.spec.ts` + `logs.spec.ts` + `room.spec.ts` ở 390 (đúng thứ tự như lượt trọn bộ) | 23/23 đạt (1,2 phút) |

Các spec khác không đổi so với lượt trọn bộ ở trên (đã đạt ở cả ba kích thước). Dev chạy bước kiểm cuối nhẹ sau khi gộp.

Spec và test mới từ lần nghiệm thu trước (gói QA, f3949e0): e2e `layout.spec.ts` (UI-A: banner, cuộn dọc, topbar, card đăng nhập, icon, chữ), `logs.spec.ts` (LG: Nhật ký, khách 401, thành viên 403, chủ đủ ba tab), `demo.spec.ts` (HD); mở rộng `room.spec.ts` (B1, B1b: KPI, Bento 1280, khoảng trống Đèn/Nhạc), `push.spec.ts`, `schedules.spec.ts`, `conversations.spec.ts`, `environment.spec.ts`, `rules.spec.ts`, `system.spec.ts`, `alerts.spec.ts`, `smoke.spec.ts`, `support/layout.ts` (đích chạm 44 px điện thoại, 32 px máy tính). Unit: backend `logs.test.ts`, `demo.test.ts`, `build-if-stale.test.ts`; frontend `nav.test.ts`, `ConnBanner.test.tsx`, `logs.test.tsx`, `demo.test.tsx`.

## Lần chạy trước (gói QA): `npm run check:full` trọn bộ, XANH

`feature/web-app` = `web/qa` f3949e0 (đủ Mức 1, Mức 2, QA). Một lần chạy, không ngắt, dưới khóa e2e, Playwright một worker, Chromium 159.0.8154.6. Bắt đầu 2026-12-02 22:58:06 UTC, xong 23:21:47 UTC (23 phút 41 giây).

| Bước | Kết quả | Thời gian |
|---|---|---|
| lint backend | Xanh | 14,2 s |
| lint frontend | Xanh | 17,4 s |
| typecheck backend | Xanh | 19,6 s |
| typecheck frontend | Xanh | 18,7 s |
| unit backend | 216/216 | 80,4 s |
| unit frontend | 151/151 (17 tệp) | 25,6 s |
| build frontend, build backend | Xanh | 21,0 s, 22,2 s |
| check:public | Xanh | 0,3 s |
| e2e backend | 4/4 | 185,0 s |
| e2e frontend 360/390/1440 (58 ca mỗi kích thước, 174 lượt) | **170 đạt, 0 hỏng**, 4 bỏ qua có chủ ý (đo độ trễ và phát hiện offline chỉ chạy ở 390) | 1013,0 s (16,8 phút) |

Không spec nào đỏ; không cần sửa thêm. Các lần chạy trước (bên dưới) giữ lại làm lịch sử.

## Các lần chạy trước

Nhánh `web/qa`, rebase trên `feature/web-app` 162150e (đã có PS, toàn bộ Mức 1 và Mức 2). Chromium 159.0.8154.6 (Playwright), một worker, dưới khóa e2e.

**Lần 1: `npm run check:full` (360/390/1440)**

| Bước | Kết quả |
|---|---|
| lint backend, lint frontend, typecheck backend, typecheck frontend | Xanh |
| unit backend | 216/216 |
| unit frontend | 151/151 |
| build frontend, build backend, check:public | Xanh |
| e2e backend | 4/4 |
| e2e frontend, 58 ca mỗi kích thước (174 lượt) | 164 đạt, 4 bỏ qua có chủ ý (đo độ trễ và offline chỉ chạy ở 390), **6 hỏng**: `push.spec` "đăng xuất gỡ đăng ký" (360, 1440), `alerts.spec` "tách mạng ESP32" (390, 1440), `rules.spec` "ngắt ESP32 → thông báo" (390, 1440) |

Cả 6 lần hỏng là lỗi của test khi chạy liền ba kích thước, không phải lỗi sản phẩm (chi tiết ở "Lỗi đã sửa"). Theo kích thước: 360: 55 đạt, 2 bỏ qua, 1 hỏng; 390: 56 đạt, 2 hỏng; 1440: 53 đạt, 2 bỏ qua, 3 hỏng. Hai ca cảnh báo/luật chỉ hỏng sau khi lượt 360 đã làm lịch sử cảnh báo dài ra.

**Lần 2 (sau khi sửa test):**
- Chạy lại cả e2e frontend ba kích thước: Claude Code dừng tiến trình vì máy thiếu RAM khi đang ở 360 (Chromium sập, các ca sau đó báo 0 ms). Không phải lỗi mã.
- Theo hướng dẫn của điều phối, chạy theo nhóm: `alerts.spec.ts`, `push.spec.ts`, `rules.spec.ts` ở 360/390/1440: **33/33 đạt** (6,8 phút).
- Các spec còn lại không đổi gì so với lần 1, nơi chúng đã đạt ở cả ba kích thước.

## Lỗi đã sửa (gói QA, chỉ sửa test, mỗi lỗi < 20 dòng)

1. **`frontend/e2e/push.spec.ts`, "đăng xuất gỡ đăng ký":** trang chuyển sang view khách (và hủy đăng ký trong trình duyệt) trước khi yêu cầu đăng xuất tới máy chủ, nên hỏi `/api/push/subscriptions/:id` ngay lúc đó đôi khi vẫn được 200. Sửa: chờ (poll) tới khi được 404. Máy chủ vẫn gỡ đăng ký đúng khi nhận yêu cầu đăng xuất.
2. **`frontend/e2e/alerts.spec.ts`:** đếm cảnh báo mới bằng "số dòng sau − số dòng trước" trên trang lịch sử 30 dòng; khi lịch sử dài hơn một trang (sau một lượt kích thước), cảnh báo mới đẩy một dòng cũ ra khỏi trang nên hiệu số là 0. Sửa: đếm các id chưa có trước đó.
3. **`frontend/e2e/rules.spec.ts` (gói LU của chính worker này):** ca mốc giờ để đồng hồ e2e ở năm 2027 trong lúc ngắt board, tạo cảnh báo mang ngày 2027 xếp trên mọi cảnh báo sau đó; ca "ngắt ESP32 → thông báo" lấy dòng đầu tiên nên đọc nhầm. Sửa: trả đồng hồ thật trước khi ngắt board, và tìm thông báo theo nội dung.

## Kết quả theo ca SPEC 8

| Ca SPEC 8 | Bằng chứng tự động | Còn lại cho chủ |
|---|---|---|
| **LAN không Internet** | `pwa.spec.ts` "trình duyệt mới, mọi host ngoài localhost bị chặn: vẫn mở trang, đăng nhập, 0 yêu cầu ra ngoài"; `control.spec.ts` (đèn có ACK, nhạc, lệnh gõ); `schedules.spec.ts` + backend `schedules.e2e.ts` (lịch chạy khi đã đóng tab); `alerts.spec.ts` (cảnh báo tới tab khi mọi host ngoài bị chặn) | Bước 2: điện thoại thật ngắt WAN, câu tiếng Việt qua micro (chữ, Qwen, TTS) |
| **Tunnel và PWA** | `pwa.spec.ts` (service worker chỉ cache vỏ, không bao giờ `/api/*`; vỏ ngoại tuyến; hai origin tách biệt); backend `pwa.e2e.ts` (origin LAN và tunnel qua proxy giả `X-Forwarded-Proto: https`) | Bước 3: mạng di động, tunnel cố định, cài và mở từ icon, ngắt tunnel mà LAN vẫn chạy |
| **Độ trễ hiển thị** | `acceptance/latency.spec.ts` (`/app/?do-tre=1`: p95 513 ms ≤ 1,5 s trên 30 sự kiện; lệnh → ACK p95 60 ms; 0 hết hạn / 10 lệnh); `acceptance/offline.spec.ts` (UI báo offline ≤ 1,5 s sau khi backend kết luận) | Bước 4: 30 sự kiện qua tunnel (≤ 3 s), rút nguồn ESP32 thật |
| **Dữ liệu, hẹn và phục hồi** | `environment.spec.ts` (fixture biết trước: biểu đồ, bảng và CSV cùng số điểm, mốc, min/max/TB, khoảng trống, 24h và 7d); `conversations.spec.ts` (10 lượt, khởi động lại, tìm lượt đầu theo từ khóa và intent, ASR "Không áp dụng"); `schedules.spec.ts`, backend `schedules.e2e.ts`, `test/web/schedules.test.ts` (khởi động lại trước giờ chỉ chạy một lần; offline lúc đến hạn ghi thất bại; bỏ lỡ khi tắt máy); `test/web/atomic-save.test.ts` (database không bao giờ bị ghi dở) | (không có) |
| **Quyền và phiên** | Backend `test/security/matrix.test.ts` (kiểm kê route, ma trận khách / token thu hồi / tài khoản / chủ), `session.test.ts` (cookie, refresh xoay vòng, Origin, logout, giới hạn đăng nhập 429), `ws-public.test.ts` (live khách, phản hồi cho khách không có khóa/token/transcript); `check:public`; frontend `security.spec.ts`, `smoke.spec.ts`. Tổng hợp: `SECURITY-REVIEW.md` | (không có) |
| **E2E responsive** | `acceptance/flow.spec.ts` ở 360/390/1440 (khách → đăng nhập → LED → hội thoại → biểu đồ/CSV → tạo/hủy hẹn và lịch → đăng xuất; không cuộn ngang, đích chạm ≥ 44 px, bàn phím giả lập không che nút, đúng chữ tiếng Việt); `control.spec.ts` "bấm đúp chỉ gửi một lệnh"; `pwa.spec.ts` "có mạng lại và tải lại tab không gửi trùng lệnh". Trình duyệt: Chromium (Playwright), phiên bản ghi ở `frontend/e2e-screenshots/chromium-version.txt` | Bước 2: một lần thử điện thoại thật |
| **Mức 2: cảnh báo** | `alerts.spec.ts` (ngoài ngưỡng đủ lâu: đúng 1 cảnh báo; phục hồi rồi vượt lại: cảnh báo mới; ngừng heartbeat: đúng 1 cảnh báo offline; tab nhận qua live khi chặn host ngoài); `test/web/alerts.test.ts` (7 ca) | Bước 5 |
| **Mức 2: Push** | `push.spec.ts` (dịch vụ push giả, service worker nhận push và hiện thông báo, đăng xuất gỡ đăng ký); `test/web/push.test.ts` (kiểm endpoint chống SSRF, không theo chuyển hướng, mã hóa RFC 8291, dọn đăng ký 404/410, quyền theo tài khoản); `alerts.spec.ts` (ngắt WAN vẫn thấy cảnh báo trên tab LAN) | Bước 6: Push trên điện thoại thật khi app ở nền |
| **Mức 2: luật** | `rules.spec.ts` (mẫu 3 bước + chuỗi cảm biến → đèn có ACK; ngắt ESP32 → thông báo; mốc giờ theo đồng hồ e2e → nói; thời gian chờ → bỏ qua có lý do); `test/web/rules.test.ts` (3 điều kiện × 3 hành động; ok, chưa xác nhận, lỗi, bỏ qua; không tự lặp; giới hạn mỗi giờ) | Bước 7 |
| **AI và cài đặt** | `system.spec.ts` (tắt lần lượt Ollama giả và bridge giả: báo đúng dịch vụ lỗi ≤ 15 giây, đèn và cảm biến vẫn dùng được; thiếu khóa và GPU được giải thích); `test/web/system.test.ts`; `test/web/assistant-settings.test.ts` (cài đặt có phiên bản, áp dụng ngay, còn sau khởi động lại, khóa Gemini không ra khỏi server) | Bước 8 (tùy chọn): tắt Ollama thật; bước 9: thử với model thật |

## Demo không cần mạch (gói HD)

| Việc | Bằng chứng tự động |
|---|---|
| `npm run demo`: backend thật + ESP32 giả + Ollama/bridge giả, cổng riêng, dữ liệu riêng `backend/.demo`, dữ liệu mẫu ở mọi màn, dải demo | `frontend/e2e/demo.spec.ts` (cổng ngẫu nhiên, thư mục tạm; đăng nhập `demo`, Phòng có cảm biến và đèn có ACK, Hội thoại, Môi trường, Lịch + hẹn giờ, Luật, Cảnh báo, Hệ thống); `backend/test/web/demo.test.ts` (dữ liệu mẫu hợp lệ, chỉ ghi một lần, chỉ trong thư mục `.demo`); `frontend/src/app/demo.test.tsx` |
| Tự build khi bản build cũ (`npm run demo`, `Khoi-dong-AIoT.bat`) | `backend/test/web/build-if-stale.test.ts`; đoạn build của `.bat` chạy thử riêng (dòng khởi động supervisor thay bằng `echo`) |
| `check:public` không lọt mật khẩu nào ngoài mật khẩu demo | `backend/test/web/check-public.test.ts` |

## Không tự động được (thuộc checklist chủ)

- Board ESP32 thật, micro và loa, model Qwen và PhoWhisper thật, giọng Microsoft An (máy phát triển không đủ RAM để chạy cùng các worker).
- Điện thoại thật: cài CA, PWA, Push khi app ở nền (iOS cần mở từ biểu tượng).
- Tunnel cố định và độ trễ qua Internet.
