import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

export const noHorizontalScroll = async (page: Page) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'page must not scroll sideways').toBeLessThanOrEqual(0);
};

/**
 * Every visible button, link and field is at least 44 × 44 px on phones and touch screens (PLAN 3.3).
 * With a mouse (desktop, ≥ 900 px) the owner wants compact controls (review 03/12): at least 32 px.
 * Same media query as src/styles/app.css.
 */
export const bigEnoughTargets = async (page: Page) => {
  const small = await page.evaluate(() => {
    const min = matchMedia('(max-width: 56.249rem), (pointer: coarse)').matches ? 44 : 32;
    const items = [...document.querySelectorAll<HTMLElement>('button, a[href], input:not([type=hidden]), select, textarea')];
    return items.flatMap(element => {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) return [];
      const label = (element.textContent || element.getAttribute('aria-label') || element.id || element.tagName).trim().slice(0, 30);
      return box.width < min || box.height < min ? [`${label} ${Math.round(box.width)}x${Math.round(box.height)}`] : [];
    });
  });
  expect(small, 'targets under 44 px (phone) / 32 px (desktop)').toEqual([]);
};
