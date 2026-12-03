# Tiến độ gói AI (giám sát AI + cài đặt trợ lý)

Nhánh `web/ai`, tách từ `feature/web-app` 0b66852, đã rebase lên `feature/web-app` d82011d (03/12, không xung đột; `aiot.gateway.ts`, `aiot.service.ts`, `matrix.ts` tự gộp, giữ dòng của cả hai bên).

## Đã xong
- **`GET /api/system/metrics`** (`@Require('authenticated')`, `web/system/`):
  - CPU và RAM ghi rõ phạm vi: `host.machine` (cả máy: CPU %, số lõi, RAM đã dùng/tổng theo byte) và `host.process` (riêng tiến trình backend: CPU % trên mọi lõi, RSS, heap). CPU tính theo chênh lệch giữa hai lần đọc, không chặn tiến trình để đo.
  - GPU qua `nvidia-smi` (tải %, VRAM MiB), timeout 2 giây, giữ 10 giây. Không có thì `available: false` và lý do bắt đầu bằng "Không có số liệu GPU" (không tìm thấy nvidia-smi, quá giờ, lỗi, không có GPU nào).
  - Probe Ollama (`GET /api/tags`: dịch vụ trả lời, model có sẵn; `GET /api/ps`: đã nạp vào bộ nhớ chưa) và voice bridge (`GET /health`: nhận dạng, bộ đọc). Timeout 1,5 giây, cache 5 giây, không bao giờ gọi `/api/chat` hay `/synthesize`. Thông báo không chứa địa chỉ nội bộ.
  - Gemini: chỉ báo có khóa hay không và lỗi gần nhất của lượt thật (không gọi thử để khỏi tốn hạn mức).
  - Nhà cung cấp thực tế cho lượt kế tiếp (`assistant.effective`: Qwen, Gemini, luật trong code hoặc không có) kèm lý do.
  - Lượt gần nhất (đọc từ `HistoryStore` của HT, mọi thiết bị): ASR, LLM, TTS, tổng; "Không đo riêng" khi Gemini nghe và hiểu trong một lần gọi hoặc khi xử lý bằng luật, "Không áp dụng" cho ASR của lệnh gõ, "Chưa đo" cho lượt cũ.
- **`GET/PATCH /api/assistant/settings`** (`web/assistant-settings/`; GET `authenticated`, PATCH `device:manage` + `@Idempotent({ required: true })`):
  - Trường: `wakeWordEnabled`, `wakeNames` (1–3 tên), `provider` (`qwen` | `gemini`), `voice` (danh sách theo nhà cung cấp, `''` = mặc định máy chủ), `fallbackEnabled`, `asrMinConfidence` (0,3–0,95 hoặc null = mặc định theo model).
  - Có phiên bản: PATCH gửi `version` đang xem; khác phiên bản hiện tại thì 409 `VERSION_CONFLICT` kèm `currentVersion`. Các lần lưu nối tiếp nhau (hai lần lưu cùng lúc: một lần thắng, lần kia 409). Zod `strict`: trường lạ (ví dụ một khóa) bị từ chối 400.
  - Lưu một dòng trong `web_assistant_settings` (migration `0090_assistant_settings`, giá trị dạng JSON). Chưa lưu lần nào thì phiên bản 0 và mọi thứ theo `.env` như trước. Lưu xong phát `settings.changed` (`deviceId: null`) và ghi nhật ký thao tác.
  - Khóa Gemini chỉ ở `.env` máy chủ: API chỉ trả `keyConfigured: true/false`; test kiểm phản hồi không chứa khóa.
  - Dự phòng: chọn Qwen thì chỉ gửi sang Gemini khi chủ bật dự phòng và có khóa; chọn Gemini mà Gemini không dùng được thì chỉ thử Qwen khi chủ bật dự phòng. Không bật thì lượt báo lỗi, không tự chuyển.
- **Chụp cấu hình lúc bắt đầu lượt:**
  - `AiotService`: thêm `AssistantConfig`, `useConfig()`, `turnConfig()` (bản đóng băng), `envAssistantConfig()`; `analyze`, `analyzeText`, `speak`, `wakeRequired`, `stripWakeWord` nhận bản chụp. Đọc lỗi Gemini gần nhất vào `geminiIssue` (không có khóa hay nội dung lượt).
  - `aiot.gateway.ts` (+11/−7 dòng, chỉ trong `processTurn` và `wakeRequired`): `processTurn` lấy `this.ai.turnConfig?.()` một lần, gắn vào `options.config` (không liệt kê, như `timing` của HT) và truyền cho mọi lời gọi `speak`; thời gian chờ phân tích/TTS theo bản chụp; `wakeRequired()` hỏi `AiotService` trước.
- **Màn Hệ thống** `/he-thong` (tab Thêm, cần đăng nhập): trạng thái Ollama, bridge, Gemini (biểu tượng + chữ + lý do + giờ kiểm), nhà cung cấp lượt kế tiếp, số đo có đơn vị và giờ lấy (đọc lại mỗi 5 giây; mất kết nối thì giữ số cuối và ghi giờ), GPU hoặc lý do không có, lượt gần nhất, form cài đặt trợ lý. Lưu qua `useCommand` (PATCH kèm phiên bản và `Idempotency-Key`); lưu xong hiện giá trị máy chủ trả về ("Đang có hiệu lực", phiên bản, giờ lưu); 409 thì tải lại giá trị mới. Giải thích được khi thiếu khóa Gemini, thiếu GPU, thiếu cầu nối giọng nói, và khi cầu nối chưa nhận chọn giọng theo lượt.

## Kiểm thử (sau rebase lên d82011d, 03/12 ~04:00)
- `npm run check` ở gốc (khóa `AIOT_E2E_LOCK`, e2e project 390): **XANH** mọi bước — lint, typecheck, unit backend 195/195, unit frontend 135/135 (14 tệp), build, check:public, e2e backend, e2e frontend 47/47.
- Test của gói: `test/web/system.test.ts` 7, `test/web/assistant-settings.test.ts` 7 (thêm ca "sau khởi động lại lượt nói dùng đúng tên gọi, ngưỡng tin cậy và giọng đã lưu"), 3 dòng ma trận quyền, Vitest `src/features/system` 8, e2e `frontend/e2e/system.spec.ts` 4/4.
- Ca SPEC 8 "AI và cài đặt" (phần tự động) đạt: tắt Ollama giả rồi bridge giả → màn Hệ thống báo đúng dịch vụ trong ≤ 15 giây, đèn có ACK và cảm biến vẫn chạy; đổi tên gọi/giọng/provider/ngưỡng, khởi động lại → lượt kế tiếp theo cấu hình đã lưu (e2e: tên gọi + Qwen qua lượt mic thật; unit: ngưỡng và giọng gửi cầu nối); thiếu khóa Gemini, thiếu GPU, thiếu giọng đều có lời giải thích.
- Lần chạy đầu có 1 lần đỏ ở `gateway.test.ts` "actual NestJS bootstrap…" (quá 15 giây khởi động) do chạy tsc song song làm máy nghẽn; chạy lại không làm gì song song thì xanh. Không liên quan thay đổi của gói.
- Ảnh 390: `frontend/e2e-screenshots/390-he-thong.png` (git bỏ qua).

## Bước tiếp theo
- Dev merge `web/ai` vào `feature/web-app` (chưa push theo lệnh điều phối).
- Ngoài gói: cầu nối giọng nói nhận `voice` (xem dưới).

## Lệch PLAN / ghi chú
- **Ngoài danh sách được sửa:** thêm `backend/test/web/system.test.ts` và `backend/test/web/assistant-settings.test.ts` (tệp mới, cách các gói trước đặt unit test).
- **`aiot.service.ts`** sửa nhiều hơn phần "chụp cấu hình": tách `analyze` thành `analyzeLocalAudio`/`analyzeGeminiAudio`, tách `geminiText` để làm dự phòng, ghi `geminiIssue`. Không đổi prompt, ngưỡng mặc định hay hành vi khi chưa lưu cài đặt; `gateway.test.ts`, `skills.test.ts`, `gemini.test.ts` vẫn xanh.
- **"Ngưỡng"** hiểu là ngưỡng tin cậy nhận dạng giọng nói (`ASR_MIN_CONFIDENCE`). Ngưỡng nhiệt/ẩm thuộc cảnh báo (`/alerts/settings`, gói CB), không lặp lại ở đây.
- **Giọng Edge (Qwen):** backend gửi `voice` trong thân `/synthesize`, nhưng `scripts/local-voice-bridge.py` hiện bỏ qua trường này (giọng đặt bằng `LOCAL_TTS_VOICE` lúc khởi động cầu nối). Màn Hệ thống nói rõ điều đó khi cầu nối không báo `voices` trong `/health`. Cần một thay đổi nhỏ trong cầu nối (ngoài danh sách của gói này): nhận `voice` bắt đầu bằng `vi-VN-` và báo `voices` trong `/health`. Giọng Gemini áp dụng ngay.
- **Bộ não chọn trên web nhưng cầu nối khởi động theo `.env`:** lúc backend khởi động, `AiotService` vẫn quyết định bật cầu nối/khởi động Ollama theo `AI_PROVIDER` (chạy trước khi đọc cài đặt). Đổi từ Gemini sang Qwen trên web khi `.env` là Gemini thì cầu nối không tự bật; màn Hệ thống báo cầu nối "Không trả lời".
- Quyền: GET dùng `authenticated` (mọi tài khoản hiện đều là chủ/admin), PATCH dùng `device:manage` như `POST /alerts/settings`.
