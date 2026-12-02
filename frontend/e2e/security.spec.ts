import { expect, test } from './fixtures/test';

// Web session (BM): refresh token only in the HttpOnly cookie, access token only in memory.
test.describe('phiên web', () => {
  test('tải lại trang vẫn giữ phiên; token không nằm trong storage hay JavaScript', async ({ page, context, openGuest, signIn, shot }) => {
    await openGuest();
    await signIn();
    const cookies = await context.cookies();
    const refresh = cookies.find(c => c.name === '__Secure-aiot_rt');
    expect(refresh, 'refresh cookie').toBeTruthy();
    expect(refresh).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict', path: '/api/auth/web' });
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, '']);

    await page.reload();
    await expect(page.getByTestId('logout')).toBeVisible();
    await expect(page.getByTestId('conn-server')).toHaveAttribute('data-state', 'online');
    // The cookie rotated on the restore.
    const rotated = (await context.cookies()).find(c => c.name === '__Secure-aiot_rt');
    expect(rotated?.value).not.toBe(refresh?.value);
    await shot('phien-sau-tai-lai');
  });

  test('đăng xuất xóa màn hình riêng, thu hồi phiên và tải lại vẫn là khách', async ({ page, context, openGuest, signIn }) => {
    await openGuest();
    await signIn();
    const before = (await context.cookies()).find(c => c.name === '__Secure-aiot_rt')!.value;
    await page.getByTestId('logout').click();
    await expect(page.getByTestId('logout')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Đăng nhập', exact: true }).first()).toBeVisible();
    // The UI clears at once; the cookie goes when the logout response arrives.
    await expect.poll(async () => (await context.cookies()).some(c => c.name === '__Secure-aiot_rt')).toBe(false);

    await page.reload();
    await expect(page.getByTestId('conn-server')).toHaveAttribute('data-state', 'online');
    await expect(page.getByTestId('logout')).toHaveCount(0);

    // The old cookie is dead on the server too (a copy kept by an attacker is useless).
    const reused = await page.request.post('/api/auth/web/refresh', {
      headers: { Origin: new URL(page.url()).origin, Cookie: `__Secure-aiot_rt=${before}` },
    });
    expect(reused.status()).toBe(401);
  });

  test('yêu cầu từ trang khác bị từ chối (Origin)', async ({ page, openGuest }) => {
    await openGuest();
    const foreign = await page.request.post('/api/auth/web/login', {
      headers: { Origin: 'https://trang-la.example' }, data: { username: 'x', password: 'y' },
    });
    expect(foreign.status()).toBe(403);
    expect((await foreign.json()).code).toBe('FORBIDDEN');
  });
});
