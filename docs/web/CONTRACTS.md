<!-- FRONTEND:BEGIN (gói NF). Phần backend của NB nằm ngoài hai dấu này; hai bên không sửa phần của nhau. -->
# Frontend

Dành cho worker các gói sau. Mọi đường dẫn tính từ `frontend/`. Chạy lệnh với `NPM_CONFIG_CACHE` và `PLAYWRIGHT_BROWSERS_PATH` trỏ vào ổ F (xem PLAN mục 3).

## Lệnh

| Lệnh | Việc |
|---|---|
| `npm run lint` · `typecheck` · `test` | ESLint · `tsc --noEmit` · Vitest (jsdom) |
| `npm run build` | Build ra `../backend/public/app/` (`base: '/app/'`, bỏ qua trong git) |
| `npm run e2e` | Playwright ở 3 project tên `360`, `390`, `1440`. Một kích thước: `npm run e2e -- --project=390` |
| `npm run dev` | Vite ở 5173, proxy `/api` tới backend cổng 3000 (chỉ dùng tay) |

`npm run check` ở thư mục gốc (NB) gọi lần lượt `lint`, `typecheck`, `test`, `build`, `e2e` của `frontend/`.

## Thêm màn vào một feature

Mỗi feature có hai file đã tạo sẵn (stub rỗng); chỉ sửa hai file này, không sửa `src/app/*`:

```ts
// src/features/<feature>/nav.ts
export const navItems: NavItem[] = [
  { id: 'schedules', label: 'Hẹn giờ', path: '/lich', icon: '◷', tab: 'schedule', order: 20 },
];
// src/features/<feature>/routes.tsx
export const routes: FeatureRoute[] = [
  { path: '/lich', element: <SchedulesPage />, requiresLogin: true },
];
```

- Kiểu `NavItem`, `FeatureRoute` nằm ở `src/app/featureTypes.ts`. Đường dẫn là tuyệt đối dưới `/app` (router có `basename`).
- `tab`: `room` · `schedule` · `history` · `more`. Điện thoại có 4 tab Phòng, Lịch, Lịch sử, Thêm; tab chỉ hiện khi có mục thuộc nó (Phòng và Thêm luôn hiện). Tab trỏ tới mục có `order` nhỏ nhất. Mục `tab: 'more'` nằm trong trang `/them`. PC liệt kê mọi mục ở thanh bên, xếp theo `order`.
- `requiresLogin: true`: khách thấy trạng thái "Cần đăng nhập" kèm nút đăng nhập.
- **Màn Phòng:** DK đăng ký route `path: '/'`. Khi có route `/`, app tự bỏ màn Tổng quan tạm của NF (`OverviewPage`).
- Đường dẫn dành riêng: `/dang-nhap`, `/them`.

## Dữ liệu và lệnh

Lấy qua hook trong `src/api/services.tsx` (không tự `fetch`, không tự mở WebSocket):

| Hook | Trả về |
|---|---|
| `useSession()` | `{ user, signedIn, session }`; `session.logout()` |
| `useDevices()` | `{ devices, primary, live }`; `devices === null` nghĩa là chưa có snapshot |
| `useConnection()` | `{ server: online\|reconnecting\|offline, device: { state: online\|offline\|unknown, lastSampleAt } }` |
| `useHttp()` | `Http` (`get`, `send`, `command`, `fetchRaw` cho CSV/blob) |
| `useServices().live` | `onEvent(handler)`, `onReset(handler)` (sự kiện live, xem dưới) |
| `useToast()` | `push('ok' \| 'warn' \| 'err', text)` |

**`device.state`** là `unknown` (không phải `offline`) khi trình duyệt không có dữ liệu mới hơn 15 giây hoặc không tới được máy chủ.

**Lệnh thay đổi** đi qua `useCommand(http)` (hoặc `http.command(spec, onState)`), không bao giờ `http.send` trực tiếp:

```ts
const cmd = useCommand<Device>(http);
await cmd.run({ path: `/api/devices/${id}/led`, body: { enabled: true },
                reconcile: async () => (await readLed()) === true });
// cmd.state: null | 'sending' | 'confirmed' | 'failed' | 'unconfirmed' | 'not-sent'
```

- Mỗi lần `run` là một thao tác mới với `Idempotency-Key` riêng (UUID); khi đang `sending`, lần `run` thứ hai bị từ chối.
- `not-sent`: trình duyệt offline hoặc máy chủ đã biết là mất, **không gửi gì**. `unconfirmed`: đã gửi nhưng mất phản hồi, hoặc `ACK_TIMEOUT`; nếu có `reconcile` thì tra lại, khớp thì thành `confirmed`. Lệnh không bao giờ tự gửi lại. Riêng 401 thì làm mới token rồi gửi lại **một** lần cùng khóa (lần đầu bị từ chối trước khi chạy).
- Lỗi ánh xạ theo `code` của PLAN 3.2 (`ApiError.code`, `ApiError.userMessage` tiếng Việt); endpoint cũ chưa có `code` thì suy từ mã trạng thái. Thêm tiếng Việt cho mã mới ở `src/api/errors.ts`.
- Hiển thị trạng thái bằng `<StatusBadge kind={state} />` (✓ Đã xác nhận · … Đang gửi · ! Chưa xác nhận · × Lỗi · ○ Offline · – Chưa gửi).

**Live** (`src/api/live.ts`): WebSocket `/api/live` (wss khi trang là https); bản tin đầu `{type:'auth', token}` hoặc `{type:'guest'}`. Nối lại sau 1 s, 2 s, 4 s … tối đa 15 s (± 20%). Trong lúc socket đứt đọc HTTP mỗi 5 s (`/api/devices` hoặc `/api/public/devices`). Dữ liệu live đến sau thắng snapshot HTTP đến trễ. Chủ: sau `ready` client lấy cursor bằng `GET /api/live/events` (không `after`), sau mỗi lần nối lại gọi `GET /api/live/events?after=<eventId>`: trả `{ reset:false, events }` thì phát từng sự kiện qua `live.onEvent`; trả `{ reset:true, cursor }` thì tải lại snapshot và gọi `live.onReset` (màn tự tải lại danh sách của mình). Sự kiện trùng `eventId` bị bỏ.

**Phiên** (`src/api/session.ts`): token chỉ ở bộ nhớ; tải lại trang là đăng nhập lại (tạm, BM đổi sang cookie). Một lần refresh dùng chung cho mọi yêu cầu đồng thời; refresh bị từ chối (401) thì phiên kết thúc, lỗi mạng thì giữ phiên. BM chỉ đổi phần bên trong, giữ nguyên `SessionApi`. Đăng xuất hoặc đổi tài khoản: live xóa snapshot riêng tư, đóng socket, nối lại làm khách.

## Giao diện chung (`src/ui`)

`Button`/`LinkButton` (≥ 44 × 44 px), `StatusBadge`, `ScreenState` (bốn trạng thái: `loading`, `empty`, `disconnected`, `forbidden`), `ConnBanner`/`ConnectionPills`, `ToastProvider`/`useToast`, định dạng giờ/số tiếng Việt (`formatTime`, `formatNumber`, ...). Màu và cỡ chữ lấy từ biến CSS trong `src/styles/tokens.css` (sáng/tối theo hệ thống, một màu nhấn); không viết màu cứng, không tải font ngoài. Mọi màn xử lý đủ bốn trạng thái; mỗi trạng thái kèm biểu tượng và chữ.

**Mã test cố định:** `conn-server` và `conn-device` (kèm `data-state`), `logout`. Các mã còn lại ở PLAN 3.3 do gói sở hữu màn thêm vào (`led-toggle`, `cmd-state`, ...). Test truy vấn theo role và tên trước.

## E2E

- `e2e/fixtures/test.ts` cung cấp: `sim` (điều khiển ESP32 giả: `setDevice`, `reset`), `openGuest(path?)`, `signIn()` (qua form thật), `expectNoSeriousA11y(label)` (axe, chặn lỗi serious/critical), `shot(name)` (ảnh vào `e2e-screenshots/`, bị git bỏ qua), `cutServer(bool)` (chặn mọi yêu cầu và socket tới backend). Tài khoản giả `OWNER` của e2e nằm cùng file.
- Backend e2e dùng cổng ngẫu nhiên: `global-setup.ts` khởi động nó và đặt `E2E_BASE_URL`. Cách điều khiển nó nằm trọn trong `e2e/support/sim.ts`.
- Mỗi spec dùng `test` từ `e2e/fixtures/test.ts`, không mở trang bằng URL tuyệt đối. Kiểm tra bố cục dùng chung ở `e2e/smoke.spec.ts` (không cuộn ngang, đích chạm ≥ 44 px, axe).
- Chạy một lúc một bộ Playwright; tắt Vite/Chromium sau mỗi lượt.
<!-- FRONTEND:END -->
