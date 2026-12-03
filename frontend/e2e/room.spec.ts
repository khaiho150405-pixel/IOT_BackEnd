import { devices } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/test';
import { bigEnoughTargets, noHorizontalScroll } from './support/layout';

const DESKTOP = {
  viewport: { width: 1280, height: 800 },
  screen: { width: 1280, height: 800 },
  isMobile: false,
  hasTouch: false,
  deviceScaleFactor: 1,
  userAgent: devices['Desktop Chrome'].userAgent,
};

/** Cells of the room grid as boxes, grouped later by their top edge. */
const gridCells = (page: Page) => page.getByTestId('room-grid').evaluate(grid => [...grid.children].map(cell => {
  const box = cell.getBoundingClientRect();
  return { name: cell.getAttribute('aria-labelledby') ?? cell.tagName, top: Math.round(box.top), height: Math.round(box.height), width: box.width };
}));

/** Cards that share a row (same top edge) are equally tall: no empty dead end beside a taller card. */
const rowsEqualHeight = async (page: Page) => {
  const cells = await gridCells(page);
  const rows = new Map<number, typeof cells>();
  for (const cell of cells) rows.set(cell.top, [...(rows.get(cell.top) ?? []), cell]);
  const shared = [...rows.values()].filter(row => row.length > 1);
  expect(shared.length, `rows with two cards: ${JSON.stringify(cells)}`).toBeGreaterThan(0);
  for (const row of shared) {
    for (const cell of row) expect(Math.abs(cell.height - row[0]!.height), `${cell.name} vs ${row[0]!.name}`).toBeLessThanOrEqual(1);
  }
  return cells;
};

/**
 * Empty space under the last element of each card body (px). Cards stretch to their row, so a card
 * much shorter than its neighbour shows a gap under its buttons (owner review: Đèn, Nhạc at 1280).
 */
const cardGaps = (page: Page) => page.getByTestId('room-grid').evaluate(grid => Object.fromEntries(
  [...grid.querySelectorAll<HTMLElement>(':scope > section')].flatMap(section => {
    const body = section.querySelector<HTMLElement>('[data-slot="card-content"]');
    const last = body?.lastElementChild;
    if (!body || body.hidden || !last) return [];
    return [[section.getAttribute('aria-labelledby') ?? '?', Math.round(body.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom)]];
  }),
));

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
    // sim.reset keeps the last reset reason: an earlier spec (logs.spec) may have left "brownout" already,
    // so first boot with another reason, or the wait below would pass before our own reboot arrives.
    await sim.reboot(1);
    await expect(page.getByTestId('diag-reset')).not.toHaveText(/brownout/, { timeout: 20_000 });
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

test.describe('Phòng: bố cục (góp ý 03/12)', () => {
  test.beforeEach(({ browserName: _browserName }, testInfo) => {
    test.skip(testInfo.project.name !== '390', 'Bố cục cố định cỡ cửa sổ: chạy một lần ở project 390.');
  });

  test('390: ba ô KPI cùng cỡ chữ, không inline style, "Mẫu cuối lúc" và tuổi mẫu ở footer, không cuộn ngang, đích chạm ≥ 44 px', async ({ page, openGuest, signIn }) => {
    await openGuest();
    const kpis = page.getByTestId('room-kpis');
    await expect(kpis.locator('dt')).toHaveText(['Nhiệt độ', 'Độ ẩm', 'Đèn']);
    const sizes = await kpis.locator('dd').evaluateAll(list => list.map(dd => getComputedStyle(dd).fontSize));
    expect(new Set(sizes).size, sizes.join(', ')).toBe(1);
    expect(await kpis.locator('dd').first().evaluate(dd => getComputedStyle(dd).fontVariantNumeric)).toContain('tabular-nums');
    const card = page.getByRole('region', { name: /ESP32/ });
    await expect(card.locator('[style]')).toHaveCount(0);
    const footer = card.locator('[data-slot="card-footer"]');
    await expect(footer.getByTestId('room-sample')).toHaveText(/^Mẫu cuối lúc \d{2}:\d{2}:\d{2}/);
    await expect(footer.getByTestId('room-sample-age')).toHaveText(/^Tuổi mẫu: /);
    await expect(kpis.getByText('Tuổi mẫu')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Điều khiển' }).getByRole('link', { name: 'Đăng nhập để điều khiển' })).toBeVisible();
    await noHorizontalScroll(page);
    await bigEnoughTargets(page);

    await signIn();
    await expect(page.getByTestId('led-toggle')).toBeVisible();
    await expect(page.getByTestId('diag-toggle')).toBeVisible();
    await noHorizontalScroll(page);
    await bigEnoughTargets(page);
  });

  test('390: chẩn đoán ESP32 thu gọn được, nhớ lựa chọn sau khi tải lại', async ({ page, openGuest, signIn }) => {
    await openGuest();
    await signIn();
    const toggle = page.getByTestId('diag-toggle');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('diag-rssi')).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('diag-rssi')).toBeHidden();
    await page.reload();
    await expect(page.getByTestId('diag-toggle')).toHaveAttribute('aria-expanded', 'false', { timeout: 15_000 });
    await page.getByTestId('diag-toggle').click();
    await expect(page.getByTestId('diag-rssi')).toBeVisible();
  });

  test.describe('máy tính 1280 × 800', () => {
    test.use(DESKTOP);

    test('khách: số đo và card "Đăng nhập để điều khiển" cùng hàng, cao bằng nhau', async ({ page, openGuest }) => {
      await openGuest();
      await expect(page.getByTestId('room-temperature')).toHaveText('27,4 °C');
      const cells = await rowsEqualHeight(page);
      expect(cells.map(cell => cell.name)).toEqual(['room-title', 'control-guest']);
      expect(cells[0]!.top).toBe(cells[1]!.top);
    });

    test('chủ: lưới Bento, card cùng hàng cao bằng nhau; chẩn đoán là dải phụ thấp hơn card chính', async ({ page, openGuest, signIn }) => {
      await openGuest();
      await signIn();
      await expect(page.getByTestId('track-nhac-nen')).toBeVisible();
      await expect(page.getByTestId('diag-rssi')).toBeVisible();
      const cells = await rowsEqualHeight(page);
      const byName = new Map(cells.map(cell => [cell.name, cell]));
      expect(byName.get('room-title')!.top).toBe(byName.get('led-title')!.top);
      expect(byName.get('music-title')!.top).toBe(byName.get('text-title')!.top);
      expect(byName.get('diag-title')!.height).toBeLessThan(byName.get('room-title')!.height);
      await noHorizontalScroll(page);
      await bigEnoughTargets(page);
    });

    test('chủ: Đèn và Nhạc không còn khoảng trống dưới nút; Đèn có dòng "Lần đổi gần nhất"', async ({ page, openGuest, signIn }) => {
      await openGuest();
      await signIn();
      await expect(page.getByTestId('track-nhac-nen')).toBeVisible();
      await expect(page.getByTestId('led-changed')).toHaveText(/^(Lần đổi gần nhất: .+|Chưa có thay đổi)$/);
      const gaps = await cardGaps(page);
      for (const name of ['led-title', 'music-title', 'text-title', 'room-title']) {
        expect(gaps[name], `${name}: ${JSON.stringify(gaps)}`).toBeDefined();
        expect(gaps[name]!, `${name}: ${JSON.stringify(gaps)}`).toBeLessThanOrEqual(40);
      }
    });
  });
});
