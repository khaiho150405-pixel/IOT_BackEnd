import { defineConfig, devices } from '@playwright/test';

// One browser at a time: the dev machine has little free memory. Run a single size with
// `npm run e2e -- --project=390`; `npm run check` runs all three. Set PLAYWRIGHT_BROWSERS_PATH to
// the shared browser folder before running.
const phone = (width: number, height: number) => ({
  ...devices['Pixel 7'],
  viewport: { width, height },
  screen: { width, height },
});

export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.ts/,
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  outputDir: './test-results',
  use: { trace: 'off', locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' },
  projects: [
    { name: '360', use: phone(360, 740) },
    { name: '390', use: phone(390, 844) },
    { name: '1440', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
});
