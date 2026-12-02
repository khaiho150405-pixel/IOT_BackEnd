import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

export const noHorizontalScroll = async (page: Page) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'page must not scroll sideways').toBeLessThanOrEqual(0);
};

/** Every visible button, link and field is at least 44 × 44 px (PLAN 3.3). */
export const bigEnoughTargets = async (page: Page) => {
  const small = await page.evaluate(() => {
    const items = [...document.querySelectorAll<HTMLElement>('button, a[href], input:not([type=hidden]), select, textarea')];
    return items.flatMap(element => {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) return [];
      const label = (element.textContent || element.getAttribute('aria-label') || element.id || element.tagName).trim().slice(0, 30);
      return box.width < 44 || box.height < 44 ? [`${label} ${Math.round(box.width)}x${Math.round(box.height)}`] : [];
    });
  });
  expect(small, 'targets under 44 px').toEqual([]);
};
