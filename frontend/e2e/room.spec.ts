import { expect, test } from './fixtures/test';
import { bigEnoughTargets, noHorizontalScroll } from './support/layout';

test.describe('Phòng: khách', () => {
  test('thấy cảm biến, mẫu cuối và nút đăng nhập, không thấy chẩn đoán hay điều khiển', async ({ page, openGuest }) => {
    await openGuest();
    await expect(page.getByTestId('room-temperature')).toHaveText('27,4 °C');
    await expect(page.getByTestId('room-humidity')).toHaveText('61 %');
    await expect(page.getByTestId('room-sample')).toHaveText(/^Mẫu cuối lúc \d{2}:\d{2}:\d{2}/);
    await expect(page.getByRole('link', { name: 'Đăng nhập để điều khiển' })).toBeVisible();
    for (const id of ['diag-rssi', 'led-toggle', 'text-input', 'music-stop']) await expect(page.getByTestId(id)).toHaveCount(0);
  });
});

test.describe('Phòng: chủ nhà', () => {
  test('thấy chẩn đoán: sóng Wi-Fi, thời gian chạy, lần khởi động ước tính và lý do', async ({ page, openGuest, signIn, shot }) => {
    await openGuest();
    await signIn();
    await expect(page.getByTestId('diag-rssi')).toHaveText('-58 dBm');
    await expect(page.getByTestId('diag-uptime')).not.toHaveText('—');
    await expect(page.getByTestId('diag-boot')).toHaveText(/\d{2}:\d{2}/);
    await expect(page.getByText(/Khởi động gần nhất \(ước tính\)/)).toBeVisible();
    await expect(page.getByTestId('diag-reset')).not.toHaveText('');
    await noHorizontalScroll(page);
    await shot('room');
  });

  test('khởi động lại thật đổi lý do và lần khởi động; kết nối lại cùng uptime thì không', async ({ page, openGuest, signIn, sim }) => {
    await openGuest();
    await signIn();
    await sim.reboot(9);
    await expect(page.getByTestId('diag-reset')).toHaveText(/brownout/, { timeout: 20_000 });
    const boot = await page.getByTestId('diag-boot').textContent();
    await sim.reconnect();
    await expect(page.getByTestId('conn-device')).toHaveAttribute('data-state', 'online');
    await page.waitForTimeout(2500);
    await expect(page.getByTestId('diag-boot')).toHaveText(boot ?? '');
    await expect(page.getByTestId('diag-reset')).toHaveText(/brownout/);
  });

  test('firmware cũ không gửi lý do: hiện "Không xác định"', async ({ page, openGuest, signIn, sim }) => {
    await openGuest();
    await signIn();
    await sim.reboot(null);
    await expect(page.getByTestId('diag-reset')).toHaveText('Không xác định', { timeout: 20_000 });
  });

  test('thiếu mẫu hiện "Chưa có mẫu"; ESP32 offline giữ mẫu cuối kèm chú thích dữ liệu cũ', async ({ page, openGuest, sim }) => {
    await openGuest();
    await sim.sensor(null, null, false);
    await expect(page.getByTestId('room-sample')).toHaveText('Chưa có mẫu');
    await expect(page.getByTestId('room-temperature')).toHaveText('—');
    await sim.sensor(26.5, 55);
    await expect(page.getByTestId('room-temperature')).toHaveText('26,5 °C');
    await sim.setDevice(false);
    await expect(page.getByTestId('conn-device')).toHaveAttribute('data-state', 'offline');
    await expect(page.getByTestId('room-sample')).toContainText('dữ liệu cũ');
  });

  test('không cuộn ngang, đích chạm đủ lớn và axe sạch khi đã đăng nhập', async ({ page, openGuest, signIn, expectNoSeriousA11y }) => {
    await openGuest();
    await signIn();
    await expect(page.getByTestId('led-toggle')).toBeVisible();
    await expect(page.getByTestId('track-nhac-nen')).toBeVisible();
    await noHorizontalScroll(page);
    await bigEnoughTargets(page);
    await expectNoSeriousA11y('phòng + điều khiển (chủ)');
  });
});
