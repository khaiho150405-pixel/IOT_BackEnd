# Nghiệm thu web app (gói QA)

Bằng chứng cho từng ca SPEC 8, Mức 1 và Mức 2. Phần không tự động được nằm trong `docs/web/CHECKLIST-CHU.md` (bước nêu ở cột cuối). Chi tiết Mức 1 (luồng nghiệm thu, cách đo độ trễ và offline): `docs/web/ACCEPTANCE-M1.md`.

Mọi kiểm thử tự động chạy trên laptop phát triển với backend giả lập (`backend/scripts/e2e-server.mjs`: cổng ngẫu nhiên, ESP32 giả lập theo đúng giao thức firmware, Ollama và voice bridge giả). Không có board, điện thoại, model hay tunnel thật.

## Lần chạy cuối: `npm run check:full` trọn bộ, XANH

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
