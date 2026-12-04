import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fixtures } from './fixtures';

for (const theme of ['light', 'dark'])
  for (const width of [390, 1280])
    test(`shop pricing in one place ${theme} ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((t) => localStorage.setItem('aero-theme', t), theme);
      await fixtures(page);
      await page.goto('/administration?tab=shops');
      const card = page.getByRole('region', { name: 'Corner and road-facing pricing' });
      await expect(card.getByLabel('Corner shop extra charge (%)')).toHaveValue('10');
      await expect(card.getByLabel('Road facing (%)')).toHaveValue('0');
      await card.getByLabel('Corner shop extra charge (%)').fill('12.5');
      const saved = page.waitForRequest(
        (r) => r.url().endsWith('/document-pricing-settings') && r.method() === 'PUT',
      );
      await card.getByRole('button', { name: /Save/ }).click();
      expect((await saved).postDataJSON()).toMatchObject({ corner_premium_pct: 12.5 });
      await page.getByRole('button', { name: 'Add shop', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByLabel('Corner shop')).toHaveValue('false');
      await expect(dialog.getByLabel('Road facing')).toHaveValue('false');
      await expect(dialog.getByLabel('Corner premium (%)')).toHaveCount(0);
      await page.keyboard.press('Escape');
      expect(
        (
          await new AxeBuilder({ page })
            .exclude('[data-sonner-toaster]')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({ path: `artifacts/shop-pricing-${theme}-${width}.png` });
    });
