# Tiến độ gói UI-A (khung và nền UI mới theo góp ý của chủ 03/12)

Nhánh `web/ui-a` (từ `feature/web-app` e52e4f9), thư mục `wt-aiot/web-nb`. Góp ý: `gop-y/2026-12-03-ui-review-chu.md`.

- [x] Tailwind CSS v4 (`@tailwindcss/vite`, đóng gói cục bộ), shadcn/ui chép vào `frontend/src/components/ui/` (button, card, input, label, badge, separator; `src/lib/utils.ts` có `cn`), `lucide-react`, `class-variance-authority`, `clsx`, `tailwind-merge`, `@radix-ui/react-slot`. Không CDN, không web font.
- [x] Token sáng/tối (`src/styles/tokens.css`): nền trung tính sáng, một màu nhấn xanh mòng két dịu; ánh xạ sang lớp Tailwind kiểu shadcn trong `src/styles/app.css`. Tên biến cũ giữ làm bí danh; lớp cũ chuyển vào `src/styles/legacy.css` (lớp `components`) với token mới để các màn của UI-B không vỡ.
- [x] Cỡ nút: máy tính chính/phụ 36 px (`sm` 32, `lg` 40); điện thoại và màn cảm ứng tối thiểu 44 px qua `[data-slot="button"]`/`.input` trong `app.css`. `bigEnoughTargets` (e2e) dùng cùng truy vấn media: 44 px điện thoại, 32 px máy tính.
- [x] `.shell` flex dọc `min-h-dvh`; `.banner-stack` đầu cột nội dung; 0/1/2 banner không đẩy `<main>`; hết thanh cuộn thừa (thanh bên không còn `min-height: calc(100dvh - 66px)`).
- [x] Topbar: thương hiệu trái; chip `Máy chủ: Trực tuyến`, `ESP32: Trực tuyến` có chấm màu; nút Đăng nhập outline `sm` dồn phải, ẩn ở `/dang-nhap` và ở trang khoá (trang khoá chỉ còn một nút Đăng nhập).
- [x] Thanh bên và tab bar: icon lucide 18 × 18, stroke 1,75, khung `NavIcon` rộng cố định. Một nguồn tên `src/app/nav.ts` (`buildTabs`, `tabSiblings`, `visibleNav`, `MORE_TAB`, `fallbackRoom`): tab lấy nhãn/icon của mục đầu, nên tab thứ ba là "Hội thoại". `NavItem.icon` là component lucide; `NavItem.ownerOnly` giữ chỗ cho "Nhật ký" của LG.
- [x] Banner demo và banner kết nối: `Banner` gọn (chữ 13 px, cao theo chữ, `md:w-fit`); dòng phụ của banner demo ẩn dưới 640 px. "Đang kết nối lại…" chỉ hiện khi kéo dài ≥ 1000 ms (`RECONNECT_BANNER_DELAY_MS`); "Mất kết nối" hiện ngay.
- [x] Trang đăng nhập: Card shadcn căn giữa, `max-w-[420px]`, cách trên 48 px trên máy tính. Trang khoá: icon `Lock` lucide, một nút Đăng nhập.
- [x] Việt hoá: Online/Offline → Trực tuyến/Ngoại tuyến (badge, chip, "ESP32 đang ngoại tuyến" ở khóa điều khiển, lỗi `DEVICE_OFFLINE` của backend web và tests), tên tab "Hội thoại"; docs CONTRACTS, OPERATIONS, CHECKLIST-CHU, PLAN, SPEC, README.
- [x] Test: `e2e/layout.spec.ts` (a–h), `src/app/nav.test.ts`, `src/ui/ConnBanner.test.tsx`; sửa `App.test.tsx`, `smoke.spec.ts`, `control.spec.ts`, `push.spec.ts` (sau đăng xuất ở trang khoá chỉ còn một nút Đăng nhập), `support/layout.ts`.

## Kiểm (2026-12-03)

`npm run check` trọn bộ bị Claude Code dừng giữa bước typecheck vì máy thiếu RAM (không phải lỗi test), nên chạy từng bước riêng:

1. lint + typecheck backend/frontend: xanh.
2. unit backend: 220/220 (sửa chữ `DEVICE_OFFLINE` trong `errors.test.ts`, `schedules.test.ts`).
3. unit frontend: 160/160 (20 tệp; thêm `nav.test.ts`, `ConnBanner.test.tsx`; sửa `App.test.tsx`, `control.test.tsx`).
4. build frontend + backend: xanh. check:public: sạch (CSS chỉ có dòng giấy phép tailwindcss, không URL tải ngoài).
5. e2e backend: xanh (dưới khóa `.e2e.lock`).
6. e2e frontend `--project=390 --workers=1` (66 test, gồm 7 test mới của `layout.spec.ts`), máy đang có worker khác chạy e2e/demo:
   - lượt 1: 65/66; `push.spec` lỗi `ECONNRESET` khi đăng nhập qua API (chạy riêng `push.spec` 2 lần: 8/8).
   - lượt 2: 65/66; `push.spec:100` lỗi thật của test cũ: tag thông báo là UUID ngẫu nhiên, có lúc chứa "36" nên `not.toContain('36')` trượt. Đã sửa test (kiểm dạng tag, chỉ tìm "36" trong phần điện thoại hiện).
   - lượt 3 (mã cuối): 62 xanh, `alerts.spec`/`environment.spec` đỏ vì hook khởi động lại backend e2e báo "Backend exited (1)" lúc máy thiếu RAM (2 test không chạy); chạy lại riêng hai spec: 5/5.
   Như vậy cả 66 test đều xanh trên mã cuối, nhưng chưa có một lượt trọn bộ sạch liền mạch vì RAM.
7. Ảnh sau UI-A: `demo-screenshots/v2/<màn>-<390|1280>-sau-uia.png` (dang-nhap, khoa, phong-khach, phong, hoi-thoai, moi-truong, lich, canh-bao, luat, he-thong, thong-bao, them). Ảnh trước: `demo-screenshots/*.png` (390/1440).

## Lệch so với yêu cầu / PLAN

- PLAN 3.3 "nút chính tối thiểu 44 × 44 px" đổi thành: 44 px trên điện thoại và màn cảm ứng, 32–40 px trên máy tính (theo góp ý của chủ). PLAN/SPEC đã ghi lại.
- Nút Đăng nhập ở topbar ẩn cả ở trang khoá (không chỉ `/dang-nhap`) để trang khoá có đúng một nút.
- `md:` của Tailwind đặt lại thành 900 px cho khớp bố cục cũ.
- Thông báo lỗi `DEVICE_OFFLINE` của backend web đổi chữ ("ESP32 đang ngoại tuyến."); mã lỗi giữ nguyên.

## UI-B cần biết

- Component có sẵn: `src/components/ui/{button,card,input,label,badge,separator}`; `src/ui` (Button/LinkButton bọc shadcn, StatusBadge, ScreenState, Banner, Toast). Thêm component shadcn khác: chép mã new-york, import `../../lib/utils`.
- Quy ước: lớp Tailwind theo token (không màu cứng), số đo dùng `tabular-nums`, icon lucide 16–18 px; giữ testid và nhãn mà e2e dùng.
- Chuyển từng màn khỏi `legacy.css` (`.card`, `.metrics`, ...) rồi xóa lớp không còn dùng. Ô KPI cùng cỡ chữ, bỏ inline style "Tuổi mẫu", `.room-grid` cân cột là việc của UI-B.
