import { expect, test as base } from '@playwright/test';
import type { Page, WebSocketRoute } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdirSync } from 'node:fs';
import { createSim } from '../support/sim';
import type { Sim } from '../support/sim';

/** Fake credentials of the e2e backend (never real accounts). */
export const OWNER = { username: 'chu-e2e', password: 'mat-khau-e2e-123' };

interface Fixtures {
  sim: Sim;
  /** Opens /app/ as a guest and waits for the first snapshot. */
  openGuest(path?: string): Promise<void>;
  /** Signs in through the real login form. */
  signIn(): Promise<void>;
  /** Fails the test on serious or critical accessibility problems. */
  expectNoSeriousA11y(label: string): Promise<void>;
  /** Saves a screenshot under frontend/e2e-screenshots (git-ignored). */
  shot(name: string): Promise<void>;
  /** Blocks (true) or restores (false) every request and live socket to the backend. */
  cutServer(blocked: boolean): Promise<void>;
}

export const test = base.extend<Fixtures>({
  baseURL: async ({ browserName: _browserName }, use) => {
    const url = process.env.E2E_BASE_URL;
    if (!url) throw new Error('E2E_BASE_URL is missing: global setup did not run');
    await use(url);
  },

  sim: [async ({ browserName: _browserName }, use) => {
    const controlUrl = process.env.E2E_CONTROL_URL;
    if (!controlUrl) throw new Error('E2E_CONTROL_URL is missing: global setup did not run');
    const sim = createSim(controlUrl);
    await sim.reset();
    await use(sim);
  }, { auto: true }],

  openGuest: async ({ page }, use) => {
    await use(async (path = '/app/') => {
      await page.goto(path);
      await expect(page.getByTestId('conn-server')).toHaveAttribute('data-state', 'online');
    });
  },

  signIn: async ({ page }, use) => {
    await use(async () => {
      await page.getByRole('link', { name: 'Đăng nhập', exact: true }).click();
      await page.getByLabel('Tên đăng nhập').fill(OWNER.username);
      await page.getByLabel('Mật khẩu').fill(OWNER.password);
      await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
      await expect(page.getByTestId('logout')).toBeVisible();
    });
  },

  expectNoSeriousA11y: async ({ page }, use) => {
    await use(async (label: string) => {
      const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      const serious = result.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
      expect(serious.map(v => `${label}: ${v.id} (${v.nodes.length}) ${v.help}`), 'axe').toEqual([]);
    });
  },

  shot: async ({ page }, use, testInfo) => {
    await use(async (name: string) => {
      mkdirSync('e2e-screenshots', { recursive: true });
      await page.screenshot({ path: `e2e-screenshots/${testInfo.project.name}-${name}.png`, fullPage: false });
    });
  },

  cutServer: async ({ page }, use) => {
    let blocked = false;
    const open: WebSocketRoute[] = [];
    await page.routeWebSocket(/\/api\/live$/, ws => {
      if (blocked) { void ws.close(); return; }
      open.push(ws);
      ws.connectToServer();
    });
    await page.route(/\/api\//, route => (blocked ? route.abort('connectionrefused') : route.continue()));
    await use(async (value: boolean) => {
      blocked = value;
      if (value) for (const ws of open.splice(0)) void ws.close();
    });
  },
});

export { expect };
export type { Page };
