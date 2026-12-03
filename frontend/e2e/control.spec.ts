import { expect, test } from './fixtures/test';

test.describe('Đèn', () => {
  test('đi qua "Đang gửi" rồi mới đổi sang "Đã xác nhận"', async ({ page, openGuest, signIn, sim }) => {
    await openGuest();
    await signIn();
    await sim.ack('slow', 1000);
    const toggle = page.getByTestId('led-toggle');
    const before = (await toggle.getAttribute('aria-checked')) === 'true';
    const word = (on: boolean) => (on ? 'Bật' : 'Tắt');
    await toggle.click();
    await expect(page.getByTestId('cmd-state')).toHaveAttribute('data-state', 'sending');
    await expect(toggle).toHaveAttribute('aria-checked', String(before)); // not before the ACK
    await expect(page.getByTestId('cmd-state')).toHaveAttribute('data-state', 'confirmed');
    await expect(toggle).toHaveAttribute('aria-checked', String(!before));
    await expect(page.getByTestId('room-led')).toHaveText(word(!before));
    await expect(page.getByTestId('cmd-state')).toHaveAttribute('data-state', 'confirmed');
    // Card footer: time of the last confirmed change (the backend's LED ACK time).
    await expect(page.getByTestId('led-changed')).toHaveText(/^Lần đổi gần nhất: \d{2}:\d{2}:\d{2}$/);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', String(before), { timeout: 15_000 });
  });

  test('bấm đúp chỉ gửi một lệnh', async ({ page, openGuest, signIn, sim }) => {
    await openGuest();
    await signIn();
    await sim.ack('slow', 600);
    const sent: string[] = [];
    page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/led')) sent.push(request.url()); });
    await page.getByTestId('led-toggle').dblclick();
    await expect(page.getByTestId('cmd-state')).toHaveAttribute('data-state', 'confirmed');
    expect(sent).toHaveLength(1);
  });

  test('mất ACK: "Chưa xác nhận", tra lại trạng thái, không tự gửi lại; ACK muộn thì thành "Đã xác nhận"', async ({ page, openGuest, signIn, sim }) => {
    await openGuest();
    await signIn();
    await sim.ack('drop');
    const sent: string[] = [];
    page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/led')) sent.push(request.url()); });
    const before = await page.getByTestId('led-toggle').getAttribute('aria-checked');
    await page.getByTestId('led-toggle').click();
    await expect(page.getByTestId('cmd-state')).toHaveAttribute('data-state', 'unconfirmed', { timeout: 20_000 });
    await expect(page.getByRole('alert')).toContainText('chưa xác nhận');
    await expect(page.getByTestId('led-toggle')).toHaveAttribute('aria-checked', before ?? 'false'); // the lamp state is not claimed
    expect(sent).toHaveLength(1);
    await expect(page.getByRole('button', { name: 'Kiểm tra lại trạng thái đèn' })).toBeVisible();
  });

  test('ESP32 ngoại tuyến: nút khóa và nói rõ lý do', async ({ page, openGuest, signIn, sim }) => {
    await openGuest();
    await signIn();
    await sim.setDevice(false);
    await expect(page.getByTestId('led-toggle')).toBeDisabled();
    await expect(page.getByTestId('led-lock')).toContainText('ESP32 đang ngoại tuyến');
  });

  test('ESP32 đang bận với lượt giọng nói: khóa với lý do riêng, rồi mở lại', async ({ page, openGuest, signIn, sim }) => {
    await openGuest();
    await signIn();
    await sim.bridge({ delayMs: 3500 });
    await sim.speak();
    await expect(page.getByTestId('led-lock')).toContainText('bận với lượt giọng nói');
    await expect(page.getByTestId('led-toggle')).toBeDisabled();
    await expect(page.getByTestId('led-toggle')).toBeEnabled({ timeout: 20_000 });
  });

  test('mất đường tới máy chủ: điều khiển khóa với lý do về máy chủ', async ({ page, openGuest, signIn, cutServer }) => {
    await openGuest();
    await signIn();
    await cutServer(true);
    await expect(page.getByTestId('led-toggle')).toBeDisabled();
    await expect(page.getByTestId('led-lock')).toContainText(/máy chủ/);
    await expect(page.getByTestId('text-input')).toBeDisabled();
    await cutServer(false);
    await expect(page.getByTestId('led-toggle')).toBeEnabled({ timeout: 25_000 });
  });
});

test.describe('Nhạc', () => {
  test('phát một bài (bấm đúp vẫn một lượt), khóa bài khác và đèn, rồi dừng đúng phiên đang phát', async ({ page, openGuest, signIn, sim }) => {
    await openGuest();
    await signIn();
    // A silent board never confirms "playback done", so the song lasts its length plus 4 s: time to look and stop.
    await sim.freeze();
    const plays: string[] = [];
    page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/music/play')) plays.push(request.url()); });
    await expect(page.getByTestId('music-stop')).toBeDisabled();
    await page.getByTestId('track-nhac-nen').dblclick();
    await expect(page.getByTestId('music-state')).toHaveAttribute('data-state', 'confirmed');
    await expect(page.getByTestId('music-now')).toContainText('Nhạc nền');
    expect(plays).toHaveLength(1);
    await expect(page.getByTestId('track-chuong-thu')).toBeDisabled();
    await expect(page.getByTestId('led-toggle')).toBeDisabled();
    await expect(page.getByTestId('led-lock')).toContainText('đang phát nhạc');
    await expect(page.getByTestId('music-stop')).toBeEnabled();
    await page.getByTestId('music-stop').click();
    await expect(page.getByTestId('music-state')).toHaveAttribute('data-state', 'confirmed');
    await expect(page.getByTestId('music-now')).toHaveCount(0);
    await expect(page.getByTestId('music-stop')).toBeDisabled();
  });
});

test.describe('Lệnh gõ', () => {
  test('"bật đèn" qua Ollama giả: hiện câu trả lời và đèn bật', async ({ page, openGuest, signIn }) => {
    await openGuest();
    await signIn();
    await page.getByTestId('text-input').fill('bật đèn giúp anh');
    await page.getByTestId('text-send').click();
    await expect(page.getByTestId('text-state')).toHaveAttribute('data-state', 'confirmed');
    await expect(page.getByTestId('text-result')).toContainText('Bạn: bật đèn giúp anh');
    await expect(page.getByTestId('text-result')).toContainText('Trợ lý:');
    await expect(page.getByTestId('text-input')).toHaveValue('');
    await expect(page.getByTestId('led-toggle')).toHaveAttribute('aria-checked', 'true');
  });

  test('đổi đèn bằng lệnh gõ (đường giọng nói) cũng ghi "Lần đổi gần nhất", và dòng đó còn sau khi khởi động lại backend', async ({ page, openGuest, signIn }) => {
    test.setTimeout(120_000);
    await openGuest();
    await signIn();
    const changed = page.getByTestId('led-changed');
    const before = await changed.textContent();
    // A new second, so the stamp of this change differs from any earlier one.
    await page.waitForTimeout(1100);
    await page.getByTestId('text-input').fill('tắt đèn giúp anh');
    await page.getByTestId('text-send').click();
    await expect(page.getByTestId('text-state')).toHaveAttribute('data-state', 'confirmed');
    await expect(changed).toHaveText(/^Lần đổi gần nhất: \d{2}:\d{2}:\d{2}$/);
    await expect(changed).not.toHaveText(before ?? '');
    const stamp = await changed.textContent();

    // LG2: ledAckAt is stored (web_led_acks) and read back when the backend starts.
    const response = await fetch(`${process.env.E2E_CONTROL_URL}/restart`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(response.ok, await response.text()).toBe(true);
    await page.context().clearCookies();
    await openGuest();
    await signIn();
    await expect(changed).toHaveText(stamp!);
  });

  test('quá 400 ký tự thì không gửi được và hiện số ký tự', async ({ page, openGuest, signIn }) => {
    await openGuest();
    await signIn();
    await page.getByTestId('text-input').fill('a'.repeat(401));
    await expect(page.getByText('401/400 ký tự')).toBeVisible();
    await expect(page.getByTestId('text-send')).toBeDisabled();
    await page.getByTestId('text-input').fill('a'.repeat(400));
    await expect(page.getByTestId('text-send')).toBeEnabled();
  });
});
