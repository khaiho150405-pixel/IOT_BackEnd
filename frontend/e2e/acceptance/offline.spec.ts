import { expect, test } from '../fixtures/test';

/**
 * Offline detection (G1, SPEC 8 "Độ trễ hiển thị"): the simulated board stops answering heartbeats.
 * Reports how long the gateway took to conclude offline (heartbeat 15 s; a 127.0.0.1 peer is allowed
 * TUNNEL_HEARTBEAT_MISSES = 3 silent periods, a LAN board 1), then requires the page to show it within
 * the live target (1.5 s) after the backend concluded. Both times come from this machine's clock.
 */
test('phát hiện offline: sau khi backend kết luận offline, UI hiện trong ≤ 1,5 s', async ({ page, baseURL, openGuest, sim }, testInfo) => {
  test.skip(testInfo.project.name !== '390', 'đo một lần (390)');
  test.setTimeout(120_000);
  await openGuest();
  await expect(page.getByTestId('conn-device')).toHaveAttribute('data-state', 'online');

  const frozenAt = Date.now();
  await sim.freeze();
  // Backend side: the public view polled every 50 ms (no browser involved).
  const backend = (async () => {
    for (;;) {
      const body = await (await fetch(`${baseURL}/api/public/devices`)).json() as { devices: { connected: boolean }[] };
      if (body.devices.length && body.devices.every(d => !d.connected)) return Date.now();
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  })();
  // Page side: the moment the device badge says offline, read inside the page on every frame.
  const shown = page.waitForFunction(
    () => document.querySelector<HTMLElement>('[data-testid="conn-device"]')?.dataset.state === 'offline' && Date.now(),
    undefined, { polling: 'raf', timeout: 90_000 },
  ).then(handle => handle.jsonValue() as Promise<number>);
  const [concludedAt, shownAt] = await Promise.all([backend, shown]);

  const lag = Math.max(0, shownAt - concludedAt);
  testInfo.annotations.push({ type: 'offline', description: `gateway phát hiện sau ${((concludedAt - frozenAt) / 1000).toFixed(1)} s; UI hiện sau ${lag} ms` });
  expect(lag).toBeLessThanOrEqual(1500);
});
