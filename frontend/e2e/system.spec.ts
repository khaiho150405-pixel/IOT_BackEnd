import { expect, OWNER, test } from './fixtures/test';
import type { APIRequestContext, Page } from '@playwright/test';
import type { Sim } from './support/sim';
import { bigEnoughTargets, noHorizontalScroll } from './support/layout';

/**
 * AI: màn Hệ thống báo đúng dịch vụ lỗi khi tắt Ollama giả hoặc bridge giả (≤ 15 giây), đèn và cảm
 * biến vẫn dùng được; cài đặt trợ lý lưu có phiên bản, còn sau khi khởi động lại backend và lượt
 * kế tiếp chạy theo cài đặt đã lưu.
 */
const DETECT_MS = 15_000;

async function ownerToken(request: APIRequestContext) {
  const response = await request.post('/api/auth/login', { data: OWNER });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).accessToken as string;
}

/** Trả cài đặt về như .env của e2e (tên "trợ lý", Qwen) để các spec khác không bị ảnh hưởng. */
async function restoreSettings(request: APIRequestContext) {
  const token = await ownerToken(request);
  const headers = { Authorization: `Bearer ${token}` };
  const current = await (await request.get('/api/assistant/settings', { headers })).json();
  const response = await request.patch('/api/assistant/settings', {
    headers: { ...headers, 'Idempotency-Key': `restore-${Date.now()}-${Math.random().toString(36).slice(2)}` },
    data: { version: current.version, wakeWordEnabled: true, wakeNames: ['trợ lý'], provider: 'qwen', voice: '', fallbackEnabled: false, asrMinConfidence: null },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

async function restartBackend() {
  const response = await fetch(`${process.env.E2E_CONTROL_URL}/restart`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  expect(response.ok, await response.text()).toBe(true);
}

/** Đèn đổi trạng thái có xác nhận và cảm biến hiện số mới: phần điều khiển không phụ thuộc AI. */
async function ledAndSensorStillWork(page: Page, sim: Sim, temperature: number) {
  await page.goto('/app/');
  await expect(page.getByTestId('logout')).toBeVisible();
  const toggle = page.getByTestId('led-toggle');
  await expect(toggle).toBeEnabled();
  const before = (await toggle.getAttribute('aria-checked')) === 'true';
  await toggle.click();
  await expect(page.getByTestId('cmd-state')).toHaveAttribute('data-state', 'confirmed');
  await expect(toggle).toHaveAttribute('aria-checked', String(!before));
  await sim.sensor(temperature, 58);
  await expect(page.getByTestId('room-temperature')).toHaveText(`${temperature.toFixed(1).replace('.', ',')} °C`);
}

async function openSystem(page: Page) {
  await page.goto('/app/he-thong');
  await expect(page.getByRole('heading', { name: 'Hệ thống', level: 2 })).toBeVisible();
}

test.describe('Hệ thống', () => {
  test('khách thấy yêu cầu đăng nhập', async ({ page, openGuest }) => {
    await openGuest('/app/he-thong');
    await expect(page.getByText('Cần đăng nhập')).toBeVisible();
  });

  test('bình thường: đủ dịch vụ, số đo có đơn vị và giờ lấy, thiếu khóa và GPU được giải thích', async ({ page, openGuest, signIn, shot, expectNoSeriousA11y }) => {
    await openGuest();
    await signIn();
    await openSystem(page);
    await expect(page.getByTestId('svc-ollama')).toHaveAttribute('data-state', 'ok');
    await expect(page.getByTestId('svc-ollama')).toContainText('Trực tuyến');
    await expect(page.getByTestId('svc-ollama')).toContainText('Mô hình');
    await expect(page.getByTestId('svc-bridge')).toHaveAttribute('data-state', 'ok');
    // e2e không có khóa Gemini: nói rõ, và lượt kế tiếp vẫn dùng Qwen.
    await expect(page.getByTestId('svc-gemini')).toHaveAttribute('data-state', 'missing_key');
    await expect(page.getByTestId('svc-gemini')).toContainText('GEMINI_API_KEY');
    await expect(page.getByTestId('sys-effective')).toHaveAttribute('data-provider', 'qwen');
    await expect(page.getByTestId('cpu-machine')).toHaveText(/^(\d+(,\d)? %|Đang đo…)$/);
    await expect(page.getByTestId('ram-machine')).toHaveText(/^\d+(,\d)? (GB|MB) \/ \d+(,\d)? GB$/);
    await expect(page.getByTestId('ram-process')).toHaveText(/^\d+(,\d)? (GB|MB)$/);
    await expect(page.getByTestId('metrics-at')).toHaveText(/^Số đo lúc \d{2}:\d{2}:\d{2}/);
    // Máy có GPU NVIDIA thì hiện tải/VRAM, không có thì "Không có số liệu GPU" kèm lý do.
    const gpu = page.getByTestId('gpu');
    if ((await gpu.getAttribute('data-available')) === 'true') await expect(gpu).toContainText(/VRAM \d.* MiB/);
    else await expect(gpu).toContainText('Không có số liệu GPU:');
    await expect(page.getByTestId('settings-effective')).toContainText('Bật: trợ lý');

    await noHorizontalScroll(page);
    await bigEnoughTargets(page);
    await expect(page.locator('#main [style]')).toHaveCount(0);
    await expect(page.locator('#main')).not.toContainText(/\b(?:Online|Offline)\b/i);
    await expectNoSeriousA11y('hệ thống');
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot('he-thong');
  });

  test('tắt lần lượt Ollama giả và bridge giả: báo đúng dịch vụ lỗi trong ≤ 15 giây, đèn và cảm biến vẫn dùng được', async ({ page, sim, openGuest, signIn }) => {
    test.setTimeout(120_000);
    await openGuest();
    await signIn();
    await openSystem(page);
    await expect(page.getByTestId('svc-ollama')).toHaveAttribute('data-state', 'ok');

    await sim.ollama({ down: true });
    let started = Date.now();
    await expect(page.getByTestId('svc-ollama')).toHaveAttribute('data-state', 'down', { timeout: DETECT_MS });
    expect(Date.now() - started).toBeLessThanOrEqual(DETECT_MS);
    await expect(page.getByTestId('svc-ollama')).toContainText('Ngoại tuyến');
    await expect(page.getByTestId('svc-bridge')).toHaveAttribute('data-state', 'ok');
    await expect(page.getByTestId('sys-effective')).toHaveAttribute('data-provider', 'rules');
    await expect(page.getByTestId('sys-effective')).toContainText('Ollama không trả lời');
    await ledAndSensorStillWork(page, sim, 29.5);

    await sim.ollama({ down: false });
    await sim.bridge({ down: true });
    await openSystem(page);
    started = Date.now();
    await expect(page.getByTestId('svc-bridge')).toHaveAttribute('data-state', 'down', { timeout: DETECT_MS });
    expect(Date.now() - started).toBeLessThanOrEqual(DETECT_MS);
    await expect(page.getByTestId('svc-ollama')).toHaveAttribute('data-state', 'ok', { timeout: DETECT_MS });
    // Thiếu cầu nối = thiếu giọng đọc trên máy: có lời giải thích.
    await expect(page.getByTestId('voice-note')).toContainText('chưa tạo được giọng đọc', { timeout: DETECT_MS });
    await ledAndSensorStillWork(page, sim, 24.5);
  });

  test.describe('cài đặt trợ lý', () => {
    test.afterEach(async ({ request }) => {
      await restoreSettings(request);
      // sim.reset() không trả câu nghe được của bridge giả về mặc định: tự trả lại.
      await fetch(`${process.env.E2E_CONTROL_URL}/bridge`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: 'trợ lý ơi bật đèn' }) });
    });

    test('đổi cài đặt, khởi động lại backend: lượt kế tiếp áp dụng cấu hình đã lưu', async ({ page, sim, openGuest, signIn }) => {
      test.setTimeout(150_000);
      await openGuest();
      await signIn();
      await openSystem(page);
      const effective = page.getByTestId('settings-effective');

      // Chọn Gemini khi máy chủ không có khóa: lưu được, và nói rõ lượt sẽ không dùng được Gemini.
      await page.getByLabel('Bộ não trợ lý').selectOption('gemini');
      const fallback = page.getByTestId('settings-fallback');
      await expect(fallback).toContainText('Dự phòng trên máy');
      await expect(fallback).toHaveRole('switch');
      await expect(fallback).not.toBeChecked();
      await fallback.press('Space');
      await expect(fallback).toBeChecked();
      await fallback.click();
      await expect(fallback).not.toBeChecked();
      await page.getByTestId('settings-save').click();
      await expect(page.getByTestId('settings-saved')).toContainText('phiên bản');
      await expect(page.getByTestId('settings-provider')).toHaveAttribute('data-provider', 'none');
      await expect(page.getByTestId('settings-reason')).toContainText('chưa có khóa');

      // Về Qwen, đổi tên gọi thành "Bông", giọng Nam Minh, ngưỡng 50 %.
      await page.getByLabel('Bộ não trợ lý').selectOption('qwen');
      await page.getByLabel('Tên gọi để đánh thức').fill('Bông');
      await page.getByLabel('Giọng đọc').selectOption('vi-VN-NamMinhNeural');
      await page.getByLabel('Ngưỡng tin cậy nhận dạng (%)').fill('50');
      await page.getByTestId('settings-save').click();
      await expect(effective).toContainText('Bật: Bông');
      await expect(effective).toContainText('Nam Minh');
      await expect(effective).toContainText('50 %');
      await expect(page.getByTestId('settings-provider')).toHaveAttribute('data-provider', 'qwen');
      // Bridge giả không báo nhận giọng theo lượt: nói rõ giọng thực tế.
      // (Probe có cache 5 giây: số của test trước có thể còn vài giây.)
      await expect(page.getByTestId('voice-note')).toContainText('chưa nhận chọn giọng', { timeout: DETECT_MS });
      const version = /phiên bản (\d+)/.exec((await effective.textContent()) ?? '')?.[1];
      expect(Number(version)).toBeGreaterThanOrEqual(2);

      await restartBackend();
      await page.reload();
      await expect(page.getByTestId('logout')).toBeVisible();
      await expect(effective).toContainText('Bật: Bông');
      await expect(effective).toContainText(`phiên bản ${version}`);
      await expect(page.getByTestId('conn-device')).toHaveAttribute('data-state', 'online', { timeout: 20_000 });

      // Lượt nói qua mic sau khi khởi động lại: tên cũ không còn gọi được trợ lý, tên mới thì được.
      const { ledEnabled } = await sim.info();
      const target = !ledEnabled;
      const command = target ? 'bật đèn' : 'tắt đèn';
      await sim.bridge({ transcript: `trợ lý ơi ${command}` });
      await sim.speak();
      await page.waitForTimeout(4000);
      expect((await sim.info()).ledEnabled, 'the old name is ignored').toBe(ledEnabled);
      await sim.bridge({ transcript: `Bông ơi ${command}` });
      await sim.speak();
      await expect.poll(async () => (await sim.info()).ledEnabled, { timeout: 20_000 }).toBe(target);
      await expect(page.getByTestId('last-provider')).toContainText('Qwen', { timeout: 15_000 });
    });
  });
});
