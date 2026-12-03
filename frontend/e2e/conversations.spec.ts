import { expect, OWNER, test } from './fixtures/test';
import type { APIRequestContext } from '@playwright/test';
import { bigEnoughTargets, noHorizontalScroll } from './support/layout';

/**
 * HT: turns are saved in SQLite with source and per-stage latency, survive a backend restart and
 * are found again by words and intent. The typed command box links to its turn.
 */
const FIRST = 'bật đèn cho buổi học chuối tiêu';
const TURNS = [
  FIRST, 'tắt đèn', 'xin chào trợ lý', 'kể chuyện quả chuối', 'bật đèn', 'tắt đèn đi', 'dừng nhạc',
  'hôm nay học gì', 'bật đèn lần nữa', 'tắt đèn trước khi ngủ',
];

async function ownerToken(request: APIRequestContext) {
  const response = await request.post('/api/auth/login', { data: OWNER });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).accessToken as string;
}

/** Sends a typed command, waiting while the board is still speaking the previous answer. */
async function typed(request: APIRequestContext, token: string, deviceId: string, text: string) {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const response = await request.post(`/api/devices/${encodeURIComponent(deviceId)}/text`, {
      headers: { Authorization: `Bearer ${token}` }, data: { text },
    });
    if (response.ok()) return response.json() as Promise<{ conversationId: string; intent: string }>;
    expect(response.status(), await response.text()).toBe(409);
    expect(Date.now()).toBeLessThan(deadline);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}

async function restartBackend() {
  const response = await fetch(`${process.env.E2E_CONTROL_URL}/restart`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  expect(response.ok, await response.text()).toBe(true);
}

test.describe('hội thoại', () => {
  test('khách thấy yêu cầu đăng nhập', async ({ page, openGuest }) => {
    await openGuest('/app/hoi-thoai');
    await expect(page.getByText('Cần đăng nhập')).toBeVisible();
  });

  test('10 lượt, khởi động lại backend, tìm đúng lượt đầu bằng từ khóa và intent; lệnh gõ có ASR "Không áp dụng"', async ({ page, sim, openGuest, signIn, shot, expectNoSeriousA11y }, testInfo) => {
    test.setTimeout(150_000);
    // The e2e database lives for the whole run (360, 390, 1440 in turn): a word only this run's turns
    // carry keeps the search counts independent of turns left by the other sizes.
    const tag = `luot${testInfo.project.name}x${Date.now().toString(36)}`;
    const turns = TURNS.map(text => (text.includes('chuối') ? `${text} ${tag}` : text));
    const { deviceId } = await sim.info();
    expect(deviceId).toBeTruthy();
    const token = await ownerToken(page.request);
    const created: string[] = [];
    for (const text of turns) created.push((await typed(page.request, token, deviceId!, text)).conversationId);
    expect(new Set(created).size).toBe(10);

    await restartBackend();

    await openGuest();
    await signIn();
    await page.goto('/app/hoi-thoai');
    const items = page.locator('[data-testid^="chat-item-"]');
    await expect(items.first()).toBeVisible();
    expect(await items.count()).toBeGreaterThanOrEqual(10);
    // Newest first.
    await expect(items.first()).toContainText(TURNS.at(-1)!);

    // The words alone or the intent alone match several turns; together only the first one.
    await page.getByTestId('chat-search').fill(tag);
    await page.getByTestId('chat-apply').click();
    await expect(items).toHaveCount(2);
    await page.getByLabel('Ý định').selectOption('led_on');
    await page.getByLabel('Nguồn').selectOption('keyboard');
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
    await page.getByLabel('Từ ngày').fill(day);
    await page.getByLabel('Đến ngày').fill(day);
    await page.getByTestId('chat-apply').click();
    await expect(items).toHaveCount(1);
    const first = page.getByTestId(`chat-item-${created[0]}`);
    await expect(first).toContainText(FIRST);
    await expect(first.getByTestId('chat-intent')).toHaveText('Bật đèn');
    await expect(first.getByTestId('chat-source')).toHaveText('Bàn phím');
    await expect(first.locator('[data-stage="asr"] dd')).toHaveText('Không áp dụng');
    await expect(first.locator('[data-stage="total"] dd')).toHaveText(/^\d+(,\d)? (ms|s)$/);
    await expect(first.locator('[data-stage="llm"] dd')).toHaveText(/^\d+(,\d)? (ms|s)$/);
    await expect(first.locator('[data-stage="llm"] [data-slot="badge"]')).toHaveCSS('font-variant-numeric', 'tabular-nums');

    await noHorizontalScroll(page);
    await bigEnoughTargets(page);
    await expect(page.locator('main [style]')).toHaveCount(0);
    const form = page.getByRole('form', { name: 'Tìm và lọc hội thoại' });
    const filters = page.getByTestId('chat-filters');
    const formBox = (await form.boundingBox())!;
    const filterBox = (await filters.boundingBox())!;
    expect(filterBox.x + filterBox.width).toBeLessThanOrEqual(formBox.x + formBox.width + 4);
    if (testInfo.project.name === '390') {
      expect(await filters.evaluate(el => el.scrollWidth)).toBeGreaterThan(filterBox.width);
    }
    // Each field can be brought fully into view by scrolling the row, even the rightmost date.
    for (const label of ['Ý định', 'Nguồn', 'Từ ngày', 'Đến ngày']) {
      const field = filters.getByLabel(label);
      await field.scrollIntoViewIfNeeded();
      const box = (await field.boundingBox())!;
      expect(box.x, label).toBeGreaterThanOrEqual(filterBox.x);
      expect(box.x + box.width, label).toBeLessThanOrEqual(filterBox.x + filterBox.width);
    }
    await noHorizontalScroll(page);
    await expectNoSeriousA11y('hội thoại');
    await first.evaluate(element => element.scrollIntoView({ block: 'start' }));
    await shot('hoi-thoai');
  });

  test('ô lệnh ở màn Phòng liên kết sang đúng lượt vừa gõ', async ({ page, openGuest, signIn }) => {
    await openGuest();
    await signIn();
    await page.getByTestId('text-input').fill('xin chào từ ô lệnh');
    await page.getByTestId('text-send').click();
    const link = page.getByRole('link', { name: 'Xem lượt này trong Hội thoại' });
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(/\/app\/hoi-thoai\?luot=/);
    const id = new URL(page.url()).searchParams.get('luot');
    const item = page.getByTestId(`chat-item-${id}`);
    await expect(item).toHaveAttribute('aria-current', 'true');
    await expect(item).toContainText('xin chào từ ô lệnh');
  });
});
