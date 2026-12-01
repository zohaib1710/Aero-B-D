import { test, expect } from '@playwright/test';
import { fixtures } from './fixtures';

for (const theme of ['light', 'dark'])
  for (const width of [390, 768, 1280, 1449, 1450, 1536, 1820]) {
    test(`large dashboard totals fit ${theme} ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript((value) => localStorage.setItem('aero-theme', value), theme);
      await fixtures(page, { largeAmounts: true });
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Recovery dashboard' })).toBeInViewport();
      const cards = page.locator('.dashboard-summary > .payment-summary');
      await expect(cards).toHaveCount(5);
      await page.evaluate(() => document.fonts.ready);
      await expect(cards.first()).toContainText('PKR 669,390,203.97');
      const geometry = await cards.evaluateAll((elements) =>
        elements.map((element) => {
          const box = element.getBoundingClientRect();
          const parent = element.parentElement!.getBoundingClientRect();
          const amount = element.querySelector('strong')!;
          const range = document.createRange();
          range.selectNodeContents(amount);
          return {
            top: box.top,
            width: box.width,
            withinGrid: box.left >= parent.left - 1 && box.right <= parent.right + 1,
            amountFits: amount.scrollWidth <= amount.clientWidth,
            amountLines: range.getClientRects().length,
          };
        }),
      );
      for (const card of geometry) {
        expect(card.withinGrid).toBe(true);
        expect(card.amountFits).toBe(true);
        expect(card.amountLines).toBe(1);
      }
      if (width >= 1450) {
        expect(new Set(geometry.map((card) => Math.round(card.top))).size).toBe(1);
        for (const card of geometry)
          expect(Math.abs(card.width - geometry[0].width)).toBeLessThan(2);
      } else if (width >= 1151) {
        expect(new Set(geometry.map((card) => Math.round(card.top))).size).toBe(2);
        expect(geometry[3].width).toBeGreaterThan(geometry[0].width);
      } else if (width > 600) {
        expect(new Set(geometry.map((card) => Math.round(card.top))).size).toBe(3);
      } else expect(new Set(geometry.map((card) => Math.round(card.top))).size).toBe(5);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      if (width === 1820)
        await expect(page).toHaveScreenshot(`dashboard-large-${theme}.png`, { fullPage: true });
    });
  }
