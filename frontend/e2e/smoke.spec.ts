import { expect, test } from './fixtures/test';
import type { Page } from '@playwright/test';

const noHorizontalScroll = async (page: Page) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'page must not scroll sideways').toBeLessThanOrEqual(0);
};

/** Every visible button, link and field is at least 44 × 44 px (PLAN 3.3). */
const bigEnoughTargets = async (page: Page) => {
  const small = await page.evaluate(() => {
    const items = [...document.querySelectorAll<HTMLElement>('button, a[href], input:not([type=hidden]), select, textarea')];
    return items.flatMap(element => {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) return [];
      const label = (element.textContent || element.getAttribute('aria-label') || element.id || element.tagName).trim().slice(0, 30);
      return box.width < 44 || box.height < 44 ? [`${label} ${Math.round(box.width)}x${Math.round(box.height)}`] : [];
    });
  });
  expect(small, 'targets under 44 px').toEqual([]);
};

test.describe('khách', () => {
  test('thấy view công khai, hai trạng thái kết nối và nút đăng nhập', async ({ page, openGuest, shot }) => {
    await openGuest();
    await expect(page.getByRole('heading', { name: 'Phòng khách' })).toBeVisible();
    await expect(page.getByTestId('conn-server')).toHaveText(/Trực tuyến/);
    await expect(page.getByTestId('conn-device')).toHaveAttribute('data-state', 'online');
    await expect(page.getByText('27,4 °C')).toBeVisible();
    await expect(page.getByText(/Sóng Wi-Fi/)).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Đăng nhập để điều khiển' })).toBeVisible();
    await expect(page.getByTestId('logout')).toHaveCount(0);
    await shot('guest');
  });

  test('bố cục đúng kích thước: không cuộn ngang, đích chạm ≥ 44 px, điều hướng đúng loại', async ({ page, openGuest }, testInfo) => {
    await openGuest();
    await noHorizontalScroll(page);
    await bigEnoughTargets(page);
    const desktop = testInfo.project.name === '1440';
    await expect(page.getByRole('navigation', { name: 'Điều hướng chính' })).toBeVisible({ visible: desktop });
    await expect(page.getByRole('navigation', { name: 'Thanh tab' })).toBeVisible({ visible: !desktop });
    await page.goto('/app/them');
    await expect(page.getByRole('heading', { name: 'Thêm' })).toBeVisible();
    await noHorizontalScroll(page);
    await page.goto('/app/dang-nhap');
    await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible();
    await noHorizontalScroll(page);
    await bigEnoughTargets(page);
  });

  test('axe không báo lỗi nghiêm trọng ở các màn chính', async ({ page, openGuest, expectNoSeriousA11y }) => {
    await openGuest();
    await expectNoSeriousA11y('phòng (khách)');
    await page.goto('/app/dang-nhap');
    await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible();
    await expectNoSeriousA11y('đăng nhập');
    await page.goto('/app/them');
    await expect(page.getByRole('heading', { name: 'Thêm' })).toBeVisible();
    await expectNoSeriousA11y('thêm');
  });

  test('đường dẫn lạ trả về trang báo không tìm thấy, không trắng trang', async ({ page, openGuest }) => {
    await openGuest('/app/khong-co-trang-nay');
    await expect(page.getByText('Không tìm thấy trang')).toBeVisible();
  });
});

test.describe('chủ nhà', () => {
  test('đăng nhập thấy thêm chẩn đoán, đăng xuất xóa dữ liệu riêng khỏi màn hình', async ({ page, openGuest, signIn, shot }) => {
    await openGuest();
    await signIn();
    await expect(page.getByText('Chủ nhà')).toBeVisible();
    await expect(page.getByText('Sóng Wi-Fi: -58 dBm')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Đăng nhập để điều khiển' })).toHaveCount(0);
    await noHorizontalScroll(page);
    await shot('owner');
    await page.getByTestId('logout').click();
    await expect(page.getByRole('link', { name: 'Đăng nhập', exact: true })).toBeVisible();
    await expect(page.getByText(/Sóng Wi-Fi/)).toHaveCount(0);
    await expect(page.getByTestId('conn-server')).toHaveAttribute('data-state', 'online');
  });

  test('sai mật khẩu hiện thông báo của máy chủ và xóa ô mật khẩu', async ({ page, openGuest }) => {
    await openGuest('/app/dang-nhap');
    await page.getByLabel('Tên đăng nhập').fill('chu-e2e');
    await page.getByLabel('Mật khẩu').fill('sai-mat-khau');
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('Sai tên đăng nhập hoặc mật khẩu.');
    await expect(page.getByLabel('Mật khẩu')).toHaveValue('');
  });

  test('tải lại trang thì phải đăng nhập lại (phiên tạm chỉ ở bộ nhớ)', async ({ page, openGuest, signIn }) => {
    await openGuest();
    await signIn();
    await page.reload();
    await expect(page.getByTestId('conn-server')).toHaveAttribute('data-state', 'online');
    await expect(page.getByTestId('logout')).toHaveCount(0);
  });

  test('màn chủ nhà qua axe không có lỗi nghiêm trọng', async ({ openGuest, signIn, expectNoSeriousA11y }) => {
    await openGuest();
    await signIn();
    await expectNoSeriousA11y('phòng (chủ)');
  });
});

test.describe('kết nối', () => {
  test('conn-device đổi theo ESP32 giả lập ngắt và nối lại, conn-server vẫn trực tuyến', async ({ page, openGuest, sim }) => {
    await openGuest();
    await expect(page.getByTestId('conn-device')).toHaveAttribute('data-state', 'online');
    await sim.setDevice(false);
    await expect(page.getByTestId('conn-device')).toHaveAttribute('data-state', 'offline');
    await expect(page.getByTestId('conn-device')).toHaveText(/Offline/);
    await expect(page.getByTestId('conn-server')).toHaveAttribute('data-state', 'online');
    await sim.setDevice(true);
    await expect(page.getByTestId('conn-device')).toHaveAttribute('data-state', 'online');
  });

  test('conn-server đổi khi mất đường tới máy chủ, ESP32 thành "chưa rõ", rồi tự nối lại', async ({ page, openGuest, cutServer }) => {
    await openGuest();
    await cutServer(true);
    await expect(page.getByTestId('conn-server')).not.toHaveAttribute('data-state', 'online');
    await expect(page.getByTestId('conn-server')).toHaveAttribute('data-state', 'offline');
    await expect(page.getByTestId('conn-device')).toHaveAttribute('data-state', 'unknown');
    await expect(page.getByText('Mất kết nối máy chủ').first()).toBeVisible();
    await noHorizontalScroll(page);
    await cutServer(false);
    await expect(page.getByTestId('conn-server')).toHaveAttribute('data-state', 'online', { timeout: 25_000 });
    await expect(page.getByTestId('conn-device')).toHaveAttribute('data-state', 'online');
  });
});
