import { readFileSync } from 'node:fs';
import { expect, test } from './fixtures/test';
import { bigEnoughTargets, noHorizontalScroll } from './support/layout';
import type { Page } from '@playwright/test';

/**
 * MT with the known history of backend/src/web/environment/fixture.ts ("Phòng mẫu (dữ liệu thử)"),
 * loaded by restarting the e2e backend with AIOT_E2E_ENV_FIXTURE=1 (removed again afterwards).
 * Chart, table and CSV must have the same points, times, min/max/averages and gaps.
 */
const FIXTURE_NAME = 'Phòng mẫu (dữ liệu thử)';
const EXTREME = { temperatureMax: 34.2, temperatureMin: 18.6, humidityMax: 92, humidityMin: 28 };

async function restartBackend(fixture: boolean) {
  const response = await fetch(`${process.env.E2E_CONTROL_URL}/restart`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ env: { AIOT_E2E_ENV_FIXTURE: fixture ? '1' : '' } }),
  });
  expect(response.ok, await response.text()).toBe(true);
}

interface CsvRow { at: string; samples: number; t: number[]; h: number[] }
function parseCsv(text: string): CsvRow[] {
  expect(text.charCodeAt(0), 'UTF-8 BOM').toBe(0xfeff);
  const [header, ...lines] = text.slice(1).trim().split(/\r\n/);
  expect(header).toBe('thoi_diem,so_mau,nhiet_do_tb,nhiet_do_min,nhiet_do_max,do_am_tb,do_am_min,do_am_max');
  return lines.map(line => {
    const c = line.split(',').map((v, i) => (i === 0 ? v : Number(v)));
    return { at: c[0] as string, samples: c[1] as number, t: [c[2], c[3], c[4]] as number[], h: [c[5], c[6], c[7]] as number[] };
  });
}

const innerGaps = (times: string[], bucketMinutes: number) =>
  times.slice(1).filter((at, i) => Date.parse(at) - Date.parse(times[i]!) > bucketMinutes * 60_000).length;

async function downloadCsv(page: Page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('csv-export').click()]);
  expect(download.suggestedFilename()).toMatch(/^moi-truong-(24h|7d)-\d{4}-\d{2}-\d{2}\.csv$/);
  return parseCsv(readFileSync((await download.path())!, 'utf8'));
}

test.describe('môi trường', () => {
  test.beforeAll(async () => { await restartBackend(true); });
  test.afterAll(async () => { await restartBackend(false); });

  test('khách thấy yêu cầu đăng nhập', async ({ page, openGuest }) => {
    await openGuest('/app/moi-truong');
    await expect(page.getByText('Cần đăng nhập')).toBeVisible();
  });

  test('biểu đồ, bảng số và CSV có cùng điểm, mốc, min/max/trung bình và khoảng trống (24 giờ và 7 ngày)', async ({ page, openGuest, signIn, shot }) => {
    await openGuest();
    await signIn();
    await page.goto('/app/moi-truong');
    await page.getByLabel('Thiết bị').selectOption({ label: FIXTURE_NAME });

    for (const [range, bucketMinutes, gaps] of [['24h', 5, 1], ['7d', 30, 3]] as const) {
      await page.getByTestId(`range-${range}`).click();
      await expect(page.getByTestId(`range-${range}`)).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByText(range === '24h' ? /Đang xem: 24 giờ gần nhất/ : /Đang xem: 7 ngày gần nhất/)).toBeVisible();
      const chart = page.getByTestId('chart-temperature');
      await expect(chart).toBeVisible();
      const points = Number(await chart.getAttribute('data-points'));
      expect(points).toBeGreaterThan(range === '24h' ? 200 : 250);
      await expect(page.getByTestId('chart-humidity')).toHaveAttribute('data-points', String(points));
      expect(Number(await chart.getAttribute('data-segments')) - 1, 'gaps on the chart').toBe(gaps);
      expect(await chart.locator('[data-gap]').count()).toBeGreaterThanOrEqual(gaps);

      const table = page.getByTestId('env-table');
      const disclosure = page.locator('main summary').filter({ hasText: 'Bảng số' });
      await expect(disclosure).toBeVisible();
      await expect(table).toBeHidden();
      await disclosure.click();
      await expect(table).toBeVisible();
      const rows = table.locator('tbody tr');
      await expect(rows).toHaveCount(points);
      const tableTimes = await rows.evaluateAll(trs => trs.map(tr => tr.getAttribute('data-at')!));

      const csv = await downloadCsv(page);
      expect(csv.length, 'CSV rows').toBe(points);
      expect(csv.map(r => r.at), 'same times').toEqual(tableTimes);
      expect(innerGaps(csv.map(r => r.at), bucketMinutes), 'gaps in the CSV').toBe(gaps);
      expect(Math.max(...csv.map(r => r.t[2]!))).toBe(EXTREME.temperatureMax);
      expect(Math.min(...csv.map(r => r.t[1]!))).toBe(EXTREME.temperatureMin);
      expect(Math.max(...csv.map(r => r.h[2]!))).toBe(EXTREME.humidityMax);
      expect(Math.min(...csv.map(r => r.h[1]!))).toBe(EXTREME.humidityMin);
      // The table shows the same averages and ranges as the CSV, row by row (Vietnamese decimal comma).
      const comma = (v: number, digits: number) => v.toFixed(digits).replace('.', ',');
      const sample = [0, Math.floor(points / 2), points - 1];
      for (const i of sample) {
        const row = csv[i]!;
        await expect(rows.nth(i)).toContainText(`${comma(row.t[0]!, 2)} (${comma(row.t[1]!, 1)}–${comma(row.t[2]!, 1)})`);
        await expect(rows.nth(i)).toContainText(`${comma(row.h[0]!, 2)} (${comma(row.h[1]!, 1)}–${comma(row.h[2]!, 1)})`);
        await expect(rows.nth(i).locator('td').nth(1)).toHaveText(String(row.samples));
      }
      // Overall min/max shown under the chart.
      await expect(page.getByText(`${comma(EXTREME.temperatureMin, 1)} – ${comma(EXTREME.temperatureMax, 1)} °C`)).toBeVisible();
      if (range === '24h') {
        await noHorizontalScroll(page);
        await bigEnoughTargets(page);
        const box = (await disclosure.boundingBox())!;
        const minTarget = await page.evaluate(() => matchMedia('(max-width: 56.249rem), (pointer: coarse)').matches ? 44 : 32);
        expect(box.width).toBeGreaterThanOrEqual(minTarget);
        expect(box.height).toBeGreaterThanOrEqual(minTarget);
        const stats = page.locator('[data-testid^="env-stats-"]');
        await expect(stats.locator('dt')).toHaveCount(4);
        await expect(stats.locator('dd')).toHaveCount(4);
        for (const tag of ['dt', 'dd']) {
          const sizes = await stats.locator(tag).evaluateAll(cells => cells.map(cell => getComputedStyle(cell).fontSize));
          expect(new Set(sizes).size, `consistent ${tag} font size`).toBe(1);
        }
        await expect(page.locator('main [style]')).toHaveCount(0);
        await page.getByTestId('env-summary').evaluate(element => element.scrollIntoView({ block: 'start' }));
        await shot('moi-truong-24h');
      }
    }
  });
});
