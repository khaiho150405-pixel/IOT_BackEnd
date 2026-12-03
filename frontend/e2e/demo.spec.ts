import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

/**
 * Smoke test of `npm run demo` (scripts/demo.mjs): its own backend on random ports and a throw-away
 * ".demo" folder (never backend/.demo), signed in with the demo account, sample data on every
 * screen, the demo banner. Runs once (390 px project); the e2e-server of the other specs is not used.
 */
const DEMO_SCRIPT = fileURLToPath(new URL('../../scripts/demo.mjs', import.meta.url));
const RUN_DIR = fileURLToPath(new URL(`../../backend/.e2e/demo-smoke-${randomBytes(3).toString('hex')}`, import.meta.url));

const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number };
    probe.close(() => resolve(port));
  });
});

let child: ChildProcess | undefined;
let baseUrl = '';
let account = { username: '', password: '' };

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  const testInfo = test.info();
  test.skip(testInfo.project.name !== '390', 'Một lần là đủ (khởi động một backend riêng).');
  testInfo.setTimeout(180_000);
  const [port, httpsPort] = [await freePort(), await freePort()];
  child = spawn(process.execPath, [DEMO_SCRIPT, '--no-build', '--host', '127.0.0.1', '--port', String(port), '--https-port', String(httpsPort),
    '--data-dir', `${RUN_DIR}/.demo`], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let output = '';
  const ready = await new Promise<{ baseUrl: string; account: typeof account }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`npm run demo not ready after 150 s\n${output.slice(-2000)}`)), 150_000);
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      const line = /AIOT_DEMO_READY (\{.*\})/.exec(output);
      if (line?.[1]) { clearTimeout(timer); resolve(JSON.parse(line[1])); }
    };
    child!.stdout?.on('data', onData);
    child!.stderr?.on('data', onData);
    child!.once('exit', code => { clearTimeout(timer); reject(new Error(`npm run demo exited (${code})\n${output.slice(-2000)}`)); });
  });
  expect(output).toContain(`https://localhost:${httpsPort}/app/`);
  expect(output).toContain('Tài khoản demo:   demo / demo1234');
  baseUrl = ready.baseUrl;
  account = ready.account;
});

test.afterAll(async () => {
  if (!child) return;
  const exited = new Promise(resolve => child!.once('exit', resolve));
  child.kill();
  await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 10_000))]);
  // The backend leaves by itself within ~1 s once the demo process is gone (watchdog).
  await new Promise(resolve => setTimeout(resolve, 2500));
  rmSync(RUN_DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

test('npm run demo: demo account, sample data on every screen, simulated board, demo banner', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(`${baseUrl}/app/dang-nhap`);
  await expect(page.getByTestId('demo-banner')).toContainText('Chế độ demo: thiết bị giả lập');
  await expect(page.getByTestId('demo-account')).toContainText(account.password);
  await page.getByLabel('Tên đăng nhập').fill(account.username);
  await page.getByLabel('Mật khẩu').fill(account.password);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();

  // Phòng: the simulated board is online, sends readings and acknowledges the lamp.
  await expect(page.getByTestId('conn-device')).toHaveAttribute('data-state', 'online');
  await expect(page.getByText('Phòng khách (demo)').first()).toBeVisible();
  await expect(page.getByText(/°C/).first()).toBeVisible();
  const toggle = page.getByTestId('led-toggle');
  await expect(toggle).toBeEnabled();
  const before = await toggle.getAttribute('aria-checked');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true');
  await expect(page.getByTestId('demo-banner')).toBeVisible();

  await page.goto(`${baseUrl}/app/hoi-thoai`);
  await expect(page.getByText('chào em, hôm nay em thế nào').first()).toBeVisible();

  await page.goto(`${baseUrl}/app/moi-truong`);
  await expect(page.getByRole('heading', { name: /Môi trường/ }).first()).toBeVisible();
  await expect(page.locator('svg').first()).toBeVisible();

  await page.goto(`${baseUrl}/app/lich`);
  await expect(page.getByText('18:30').first()).toBeVisible();
  await expect(page.getByText('23:00').first()).toBeVisible();
  await expect(page.getByText('Nhắc tắt điều hòa').first()).toBeVisible();

  await page.goto(`${baseUrl}/app/luat`);
  await expect(page.getByText(/Nếu nhiệt độ > 33 °C/).first()).toBeVisible();
  await expect(page.getByText(/Đã gửi thông báo/).first()).toBeVisible();

  await page.goto(`${baseUrl}/app/canh-bao`);
  await expect(page.getByText(/Độ ẩm cao/).first()).toBeVisible();
  await expect(page.getByText(/ESP32 mất kết nối/).first()).toBeVisible();

  await page.goto(`${baseUrl}/app/he-thong`);
  await expect(page.getByRole('heading', { name: /Hệ thống/ }).first()).toBeVisible();
});
