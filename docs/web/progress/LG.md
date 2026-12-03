# Tiến độ gói LG (màn Nhật ký, theo yêu cầu giảng viên)

Nhánh `web/lg` (từ `web/ui-a` 1f9e0c6), thư mục `wt-aiot/web-lg`. Hợp đồng API: `docs/web/CONTRACTS.md` mục "Nhật ký (gói LG)"; bảo mật: `docs/web/SECURITY.md` mục 7.

## Bước 1: backend

- [x] Module `backend/src/web/logs/` (đăng ký `LogsModule` trong `src/web/index.ts`):
  - `query.ts`: ba tab (`actions`, `device`, `system`), mức, nguồn, `from/to`, `q`, cursor `(thời điểm, id)`, `newer` cho theo dõi trực tiếp, `limit` 1–100, CSV ≤ 5000 dòng (BOM, chặn công thức).
  - `sources.ts`: gộp nhiều bảng theo cùng cursor (audit, lần chạy lịch, lần chạy luật, cảnh báo mở/đóng, sự kiện thiết bị, lần khởi động lại); id có tiền tố nguồn nên cùng thời điểm vẫn ổn định; tìm theo chữ tiếng Việt có dấu (hàm `aiot_lower` cho sql.js), theo nhãn ("bật đèn" ra `led:on`), kiểm lại sau redact.
  - `system-log.ts`: bộ đệm vòng 2000 dòng bọc `console.*` (vẫn in như cũ), phân loại nguồn (backend, esp32, bridge, ollama, tts, voice, mqtt, auth, db), đánh dấu dòng hội thoại `private`.
  - `redact.ts`, `log-files.ts` (chặn path traversal, chỉ đọc 2 MB cuối), `logs.service.ts` (ghi sự kiện ESP32, lý do mất kết nối lấy từ dòng log heartbeat/close, ACK timeout từ audit, dòng trạng thái Ollama/bridge/TTS khi đổi trạng thái, thông báo live có throttle), `logs.controller.ts`, `demo.ts`.
- [x] Migration `0100_device_events` (bảng `web_device_events`, xóa dòng > 90 ngày khi khởi động).
- [x] Live: loại sự kiện mới `log.line` (`refId` = tab, `deviceId: null`, không nội dung), tối đa 1 lần / 1,5 s mỗi tab.
- [x] Ma trận quyền: 4 dòng `audit:view` (khách/token thu hồi 401).
- [x] Demo: `scripts/demo-server.mjs` ghi tệp mẫu vào `.demo/logs` (`voice-bridge.log`, `backend-truoc.log`) và đặt `AIOT_LOG_DIR`; `src/web/logs/demo.ts` ghi 8 sự kiện thiết bị, 2 lần khởi động lại, 8 thao tác (một lần) và 10 dòng hệ thống mẫu (mỗi lần chạy). Chế độ demo không bao giờ đọc `backend/logs` thật.
- [x] Unit `backend/test/web/logs.test.ts` (11 test): redact (token, cookie, Authorization, JWT, khóa Gemini, VAPID, endpoint Push, mật khẩu, biến môi trường bí mật), path traversal, giới hạn trang/CSV, bộ đệm console, gộp và phân trang tab Thao tác, tab Thiết bị, tab Hệ thống + theo dõi, tệp log, seed demo, HTTP 401/200 + live chỉ tới chủ.

### Sửa ngoài `src/web/logs/**` (đều nhỏ)

| Tệp | Thay đổi | Lý do |
|---|---|---|
| `backend/src/auth/auth.service.ts` | +10 dòng: `onAudit(listener)`, gọi sau khi ghi audit | thông báo live tab Thao tác, bắt ACK timeout cho tab Thiết bị |
| `backend/src/web/live/live-events.ts` | 2 dòng: thêm `'log.line'` vào loại sự kiện | sự kiện live của màn Nhật ký |
| `backend/.gitignore` | +1 dòng `!/src/web/logs/` | dòng `logs/` (log của supervisor) đang làm git bỏ qua thư mục module |
| `backend/test/web/app-shell.test.ts` | 1 dòng: đếm 13 module | thêm `LogsModule` |
| `backend/src/web/index.ts` | đăng ký `LogsModule` | |

### Kết quả kiểm (2026-12-03)

- lint backend: xanh. typecheck backend: xanh.
- unit backend: 231 test; 229–231 qua tùy tải máy. Hai test khởi động tiến trình thật có hạn giờ (`gateway.test.ts` "actual NestJS bootstrap" hạn 15 s, `network.test.ts` HTTPS) đỏ khi một worker khác đang chạy e2e cùng lúc; chạy riêng đều qua (13,0 s và 11,6 s). Lần chạy cả bộ lúc máy rảnh hơn: 230/231, test bootstrap 15,2 s (vượt 15 s), kể cả khi tạm gỡ `LogsModule`. Test real-app ban đầu của `logs.test.ts` (khởi động cả AppModule) làm test đó chậm thêm nên đã thay bằng Nest tối thiểu + LiveHub thật.

- Chạy thử demo thật (dưới khóa `.e2e.lock`, cổng ngẫu nhiên, thư mục `.demo` riêng trong scratchpad, tắt sau khi xong): khách 401; Thao tác 22 mục (info/warn/error; web, app, voice, schedule, rule, alert); Thiết bị 11 mục (connection, boot, ack; có `error` brownout); Hệ thống 20 dòng (esp32, backend, bridge, tts, voice, ollama); 2 tệp mẫu đọc được, `..%2F..%2F.env` 404; CSV 200; bật đèn rồi gọi `newer=` nhận đúng "Bật đèn ok"; không có token hay mật khẩu demo trong mọi phản hồi.

## Bước 2: frontend (chờ Dev báo)

- [ ] Màn Nhật ký (shadcn) trên sidebar và menu Thêm ở mobile, ba tab, lọc, tìm, tải thêm, Theo dõi trực tiếp, xuất CSV; e2e 390.
