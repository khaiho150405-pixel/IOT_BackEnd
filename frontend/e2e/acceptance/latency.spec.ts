import { expect, test } from '../fixtures/test';

/**
 * Measuring mode /app/?do-tre=1 (G1, SPEC 8 "Độ trễ hiển thị") on the laptop with the simulated
 * board: at least 30 painted events (new samples and LED ACKs), p95 ≤ 1.5 s; command → ACK times
 * and timeouts are counted. Browser and backend share this machine's clock.
 */
test('chế độ đo độ trễ: 30 sự kiện, p95 ≤ 1,5 s, lệnh đèn → ACK không hết hạn', async ({ page, openGuest, signIn, sim, shot }, testInfo) => {
  test.skip(testInfo.project.name !== '390', 'đo một lần (390), số đo không phụ thuộc kích thước màn hình');
  test.setTimeout(90_000);
  await openGuest();
  await signIn();
  await page.goto('/app/?do-tre=1');
  const panel = page.getByTestId('latency-panel');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('latency-run')).toBeEnabled();

  await page.getByTestId('latency-run').click();
  // Fresh samples a little slower than the live push (500 ms), so each one is painted on its own.
  for (let i = 0; i < 26; i++) {
    await sim.sensor(24 + i / 10, 55 + (i % 5));
    await page.waitForTimeout(650);
  }
  const count = page.getByTestId('latency-count');
  await expect.poll(async () => Number(await count.getAttribute('data-count')), { timeout: 20_000 }).toBeGreaterThanOrEqual(30);
  await expect(page.getByTestId('latency-run')).toBeEnabled({ timeout: 20_000 });
  const p95 = Number(await page.getByTestId('latency-p95').getAttribute('data-ms'));
  expect(p95).toBeLessThanOrEqual(1500);
  await expect(page.getByTestId('latency-verdict')).toContainText('Đạt');
  await expect(page.getByTestId('latency-commands')).toHaveText('10');
  await expect(page.getByTestId('latency-timeouts')).toHaveText('0');
  testInfo.annotations.push({ type: 'p95', description: `${p95} ms; ${await count.textContent()}; lệnh→ACK ${await page.getByTestId('latency-cmd').textContent()}` });
  await panel.scrollIntoViewIfNeeded();
  await shot('do-tre');
});
