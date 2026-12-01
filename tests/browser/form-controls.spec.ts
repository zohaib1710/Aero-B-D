import { test, expect, type Locator } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fixtures } from './fixtures';

async function appearance(control: Locator) {
  return control.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      height: style.height,
      radius: style.borderRadius,
      background: style.backgroundColor,
      color: style.color,
      font: style.fontSize,
      arrow: style.backgroundImage,
      arrowPosition: style.backgroundPosition,
      paddingRight: style.paddingRight,
    };
  });
}

for (const theme of ['light', 'dark'])
  for (const width of [390, 768, 1280, 1536]) {
    test(`shared form controls ${theme} ${width}`, async ({ page }) => {
      test.setTimeout(60000);
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript((t) => localStorage.setItem('aero-theme', t), theme);
      await fixtures(page);
      await page.goto('/');
      const floor = page.getByLabel('Filter by floor');
      await expect(floor).toBeVisible();
      const reference = await appearance(floor);
      expect(reference.height).toBe('40px');
      expect(reference.arrow).toContain('data:image/svg+xml');

      await page.goto('/sales/new');
      const customer = page.getByLabel('Customer', { exact: true });
      await expect(customer).toBeVisible();
      expect(await appearance(customer)).toEqual(reference);
      await expect(page.getByLabel('Search customers', { exact: true })).toBeVisible();
      await expect(page.getByLabel('Search shops', { exact: true })).toBeVisible();
      await customer.selectOption('1');
      await page.getByLabel('Available shop', { exact: true }).selectOption('1');
      await page.getByLabel('Allocation due date', { exact: true }).fill('2027-02-10');
      await page.getByLabel('Confirmation due date', { exact: true }).fill('2027-03-10');
      await page.getByLabel('Possession due date', { exact: true }).fill('2029-06-10');
      const booking = page.getByLabel('Booking amount (PKR)', { exact: true });
      await booking.fill('450000');
      await expect(
        page.getByRole('button', { name: 'Create sale and record booking' }),
      ).toBeEnabled();
      const inputStyle = await appearance(booking);
      expect(inputStyle.height).toBe(reference.height);
      expect(inputStyle.background).toBe(reference.background);
      expect(inputStyle.font).toBe(reference.font);

      await page.goto('/payments');
      const status = page.getByLabel('Payment status');
      await expect(page.getByRole('columnheader', { name: 'Received', exact: true })).toBeVisible();
      const download = page.getByRole('link', { name: 'Download receipt', exact: true }).first();
      const actionCell = page.locator('td').filter({ has: download });
      const buttonBox = (await download.boundingBox())!;
      const cellBox = (await actionCell.boundingBox())!;
      expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(cellBox.x + cellBox.width);
      expect(await appearance(status)).toEqual(reference);
      const search = page.getByLabel('Search', { exact: true });
      const selectBox = (await status.boundingBox())!;
      const searchBox = (await search.boundingBox())!;
      if (width >= 768)
        expect(
          Math.abs(selectBox.y + selectBox.height - searchBox.y - searchBox.height),
        ).toBeLessThan(1);
      else {
        expect(searchBox.y).toBeGreaterThan(selectBox.y);
        expect(searchBox.width).toBeCloseTo(selectBox.width, 0);
      }
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`payments-controls-${theme}-${width}.png`, {
        fullPage: true,
        maxDiffPixelRatio: 0,
      });
      expect(
        (
          await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await status.focus();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/status=pending/);
      await search.focus();
      expect(await search.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe(
        'solid',
      );
      await search.fill('Ahmed');
      await expect(page).toHaveURL(/q=Ahmed/);
      await expect(status).toHaveValue('pending');
    });
  }
