# Tiến độ gói HT (hội thoại SQLite + độ trễ)

Nhánh `web/ht`, tách từ `feature/web-app` 04e9e03 (đã có NB, NF, BM, DK, MT).

## Đã xong
- **Lưu trữ** (`aiot/history.ts`, `aiot/entities/chat-log.entity.ts`):
  - Chạy SQLite: bảng `aiot_chat_log` trên DataSource chung (migration `0030_chat_log`, thực thể đăng ký qua `web/conversations/entities.ts`).
  - Có `DATABASE_URL`: giữ DataSource PostgreSQL riêng như cũ, thêm migration TypeORM `ChatLatency1764720000000` (cột mới đều nullable, thêm chỉ mục). Không có máy chủ PostgreSQL nên phần này chưa chạy thử.
  - Không có `DatabaseService` (unit test cũ): giữ trong bộ nhớ.
  - Mỗi lượt lưu: ID, thiết bị, transcript, reply, intent, thời điểm, nguồn (`mic` / `keyboard`), provider thực tế, kết quả, `asrMs`, `llmMs`, `ttsMs`, `totalMs`, `firstAudioMs`. Chỉ mục (thiết bị, thời điểm, ID). Không lưu audio.
  - Ghi xong thì phát `conversation.created` (`refId` = ID lượt).
- **Đo thời gian:**
  - `aiot.service.ts` điền `TurnTiming`: ASR quanh `transcribe`, LLM quanh lời gọi Qwen/Gemini, và provider (`ollama:<model>`, `gemini:<model>`, `rules`, `rules:ollama-failed`).
  - `aiot.gateway.ts` tính mốc từ lúc kết thúc thu âm hoặc nhận lệnh:
    - `totalMs`: tới khi câu trả lời hiện ra;
    - `ttsMs`: thời gian riêng của TTS (TTS chạy song song với chờ ACK đèn nên không cộng vào khâu khác);
    - `firstAudioMs`: tới khung âm thanh đầu tiên.
  - Hàng được ghi lúc câu trả lời hiện ra. TTS, tiếng đầu tiên và kết quả cuối được điền sau bằng `finish`.
  - Kết quả (`outcome`):
    - `ok`, `tts_fallback`, `no_voice`, `interrupted`: đã có câu trả lời;
    - `failed`, `timeout`: chưa có câu trả lời.
  - Lượt hỏng trước khi có câu trả lời chỉ được ghi khi là lệnh gõ, hoặc lượt nói đã hiểu được ý (ví dụ đèn không có ACK). Lời nói trong phòng không gọi trợ lý thì không ghi.
- **Cửa sổ ngữ cảnh của AI không đổi:** vẫn là 5 lượt gần nhất **có câu trả lời**, xếp cũ trước. Lượt `failed`/`timeout` không vào ngữ cảnh.
- **API** `GET /api/devices/:deviceId/conversations?q=&intent=&source=&from=&to=&cursor=&limit=` (`@Require('device:chat')`, thêm một dòng ma trận):
  - trả `{ items, nextCursor }`; mặc định 30, tối đa 100;
  - thứ tự: thời điểm giảm dần, rồi ID giảm dần;
  - cursor là base64url của (thời điểm, ID);
  - `q` tìm trong transcript và reply, `%` và `_` hiểu theo nghĩa đen;
  - tham số sai trả 400 `VALIDATION`.
- **Lệnh gõ** (`POST .../text`) trả thêm `conversationId`. `ConversationLinkSlot` (thư mục `control` của DK) hiện nút "Xem lượt này trong Hội thoại", dẫn tới `/hoi-thoai?luot=<id>`; lượt đó được tô viền và cuộn tới.
- **Màn Hội thoại** `/hoi-thoai` (đứng đầu tab Lịch sử):
  - mới nhất trước; tìm theo chữ, lọc ý định, nguồn, từ ngày, đến ngày; "Xem lượt cũ hơn";
  - tải lại khi có `conversation.created` hoặc live reset;
  - đủ bốn trạng thái màn hình.
  - Độ trễ từng khâu:
    - lượt cũ: "Chưa đo";
    - ASR của lệnh gõ: "Không áp dụng";
    - Gemini nghe và quyết định trong một lần gọi: "Không đo riêng";
    - luật trong code: "Không dùng mô hình".

## Kiểm thử
- `npm run check` gốc XANH (cùng commit, trừ phần CSS bộ lọc ngày và ảnh ở bước sau; bước đó chạy lại build + e2e, xanh):
  - unit backend 167/167, trong đó `test/web/conversations.test.ts` 6 ca: phân trang ổn định khi trùng thời điểm, bộ lọc, kiểm tham số, cửa sổ ngữ cảnh (SQLite và bộ nhớ), sự kiện và `finish`, mốc thời gian qua gateway (gõ, gõ lỗi, nói);
  - unit frontend 114/114;
  - e2e backend xanh; e2e 390: 33/33.
- **E2E `conversations.spec.ts`:** tạo 10 lượt gõ, khởi động lại backend, tìm lượt đầu bằng "chuối" + ý định "Bật đèn" + nguồn "Bàn phím" (chữ hoặc ý định riêng lẻ đều khớp nhiều lượt). ASR hiện "Không áp dụng". Kiểm thêm bố cục (không cuộn ngang, đích chạm ≥ 44 px, ô ngày nằm trong thẻ) và axe. Có ca liên kết từ ô lệnh sang lượt.
- Ảnh 390: `frontend/e2e-screenshots/390-hoi-thoai.png` (git bỏ qua).

## Lệch PLAN / ghi chú
- **Ngoài danh sách HT:**
  - sửa `frontend/src/features/control/ConversationLinkSlot.tsx`: chỗ DK chừa sẵn cho HT, PLAN giao HT điền;
  - thêm một dòng vào `backend/test/security/matrix.ts`.
- `TurnOptions.timing` gắn dạng không liệt kê (non-enumerable), để `skills.test.ts` (so sánh nguyên object options) không phải sửa.
- Tìm chữ không phân biệt hoa thường chỉ với chữ ASCII: `lower()` của SQLite không hạ chữ có dấu viết hoa ("Ậ").
- Quyền đọc hội thoại là `device:chat`: ai được trò chuyện thì được đọc. Hiện mọi tài khoản đều có quyền này.
- E2E chưa có lượt nói qua mic. Lượt mic được kiểm bằng unit qua gateway thật với AI giả.
