# Nghiệm thu web app (gói QA)

Bằng chứng cho từng ca SPEC 8, Mức 1 và Mức 2. Phần không tự động được nằm trong `docs/web/CHECKLIST-CHU.md` (bước nêu ở cột cuối). Chi tiết Mức 1 (luồng nghiệm thu, cách đo độ trễ và offline): `docs/web/ACCEPTANCE-M1.md`.

Mọi kiểm thử tự động chạy trên laptop phát triển với backend giả lập (`backend/scripts/e2e-server.mjs`: cổng ngẫu nhiên, ESP32 giả lập theo đúng giao thức firmware, Ollama và voice bridge giả). Không có board, điện thoại, model hay tunnel thật.

## Lần chạy tổng

> **CHƯA CHẠY.** Chờ gói PS merge, rồi rebase và chạy `npm run check:full` (360/390/1440) một lần dưới khóa e2e. Kết quả điền ở đây.

| Bước | 360 | 390 | 1440 |
|---|---|---|---|
| lint, typecheck, unit backend, unit frontend, build, check:public, e2e backend | (chạy một lần) | | |
| e2e frontend | | | |

Lần chạy gần nhất đã có (gói LU, `feature/web-app` 00a9802, chỉ 390): unit backend 206/206, unit frontend 142/142, e2e backend 4/4, e2e 390 50/51 (ca hỏng là ca luật, đã sửa, `rules.spec.ts` sau sửa 4/4).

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

## Không tự động được (thuộc checklist chủ)

- Board ESP32 thật, micro và loa, model Qwen và PhoWhisper thật, giọng Microsoft An (máy phát triển không đủ RAM để chạy cùng các worker).
- Điện thoại thật: cài CA, PWA, Push khi app ở nền (iOS cần mở từ biểu tượng).
- Tunnel cố định và độ trễ qua Internet.
