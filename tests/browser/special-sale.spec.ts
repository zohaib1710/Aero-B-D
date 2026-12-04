import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fixtures } from './fixtures';

const preview = {
  net_price: '4050000',
  list_price: '4500000',
  discount_pct: '10',
  discount_amount: '450000',
  remaining_balance: '3645000',
  preview_token: 'special-preview',
  schedule: [
    { seq: 0, kind: 'booking', due_date: '2026-12-04', amount: '405000' },
    { seq: 1, kind: 'custom', due_date: '2027-02-10', amount: '1000000' },
    { seq: 2, kind: 'unscheduled', due_date: null, amount: '2645000' },
  ],
  application_checklist: { complete: true, missing: [] },
};
const accessible = async (page: Page) =>
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);

for (const theme of ['light', 'dark'])
  for (const width of [390, 1280])
    test(`special sale entry ${theme} ${width}`, async ({ page }) => {
      test.setTimeout(60000);
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript((t) => localStorage.setItem('aero-theme', t), theme);
      await fixtures(page);
      const plans: any[] = [];
      await page.route('**/api/v1/sales/preview', (route) => {
        plans.push(route.request().postDataJSON().plan);
        return route.fulfill({ json: preview });
      });
      await page.goto('/sales/new');
      await page.getByLabel('Customer', { exact: true }).selectOption('1');
      await page.getByLabel('Available shop', { exact: true }).selectOption('1');
      await page.getByRole('checkbox', { name: /Special sale/ }).check();
      await expect(page.getByLabel('Allocation due date', { exact: true })).toHaveCount(0);
      const create = page.getByRole('button', { name: 'Create sale and record booking' });
      // No rows is allowed.
      await expect(create).toBeEnabled();
      expect(plans.at(-1)).toEqual({ booking_amount: '450000.00', payments: [] });
      await page.getByRole('button', { name: 'Add payment' }).click();
      await expect(create).toBeDisabled();
      await page.getByLabel('Payment 1 due date').fill('2027-02-10');
      await page.getByLabel('Payment 1 amount (PKR)').fill('1000000');
      await expect(create).toBeEnabled();
      expect(plans.at(-1).payments).toEqual([{ due_date: '2027-02-10', amount: '1000000' }]);
      await expect(page.getByText('Balance without schedule')).toBeVisible();
      await expect(page.getByText('No due date', { exact: true })).toBeVisible();
      await accessible(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({
        path: `artifacts/special-sale-${theme}-${width}.png`,
        fullPage: true,
      });
      await page.getByRole('button', { name: 'Remove payment 1' }).click();
      await expect(create).toBeEnabled();
      await page.getByRole('checkbox', { name: /Special sale/ }).uncheck();
      await expect(page.getByLabel('Allocation due date', { exact: true })).toBeVisible();
    });
