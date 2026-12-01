import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fixtures } from './fixtures';

test('combined schedules preserve selection and pages through navigation, reload and PDF links', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto('/customers/1?tab=schedule');
  const region = page.getByRole('region', { name: 'Customer payment schedules' });
  await expect(region.getByText('26 records')).toBeVisible();
  await expect(region.getByText('PKR 2,600,000', { exact: true })).toBeVisible();
  await region.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(region.getByText('Page 2 of 2')).toBeVisible();
  await page.getByLabel('Shop / sale schedule').selectOption('4');
  await expect(page).toHaveURL(/sale_id=4/);
  await expect(page).not.toHaveURL(/page=2/);
  await expect(region.getByText('13 records')).toBeVisible();
  await expect(region.getByText('PKR 1,300,000', { exact: true })).toBeVisible();
  await expect(region.getByRole('link', { name: 'Download PDF' })).toHaveAttribute(
    'href',
    /customer-schedule\?.*customer_id=1.*sale_id=4.*download=true/,
  );
  await page.reload();
  await expect(page.getByLabel('Shop / sale schedule')).toHaveValue('4');
  await page.goBack();
  await expect(page.getByLabel('Shop / sale schedule')).toHaveValue('');
  await expect(region.getByText('Page 2 of 2')).toBeVisible();
  await page.goForward();
  await expect(page.getByLabel('Shop / sale schedule')).toHaveValue('4');
});
test('sale schedule and customer receipts expose explicit authenticated document actions to officers', async ({
  page,
}) => {
  await fixtures(page, { officer: true });
  await page.goto('/sales/1');
  const panel = page.getByRole('tabpanel', { name: 'Payment schedule', exact: true });
  await expect(panel.getByRole('link', { name: 'Download PDF' })).toHaveAttribute(
    'href',
    /schedule\?sale_id=1&download=true/,
  );
  await expect(panel.getByRole('columnheader', { name: 'Confirmed principal paid' })).toBeVisible();
  await page.goto('/customers/1?tab=receipts');
  await expect(page.getByRole('link', { name: 'Download receipt' })).toHaveAttribute(
    'href',
    /receipt\?receipt_id=1&download=true/,
  );
  await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
});
test('schedule errors and empty states recover without showing stale rows', async ({ page }) => {
  await fixtures(page);
  let state = 'error';
  await page.route('**/api/v1/customers/1/schedule?**', async (route) => {
    if (state === 'error')
      return route.fulfill({
        status: 400,
        json: { error: { message: 'This sale does not belong to this customer' } },
      });
    if (state === 'empty')
      return route.fulfill({
        json: {
          customer: { id: 1, name: 'Fixture' },
          sales: [],
          items: [],
          total: 0,
          page: 1,
          pageSize: 25,
          as_of: '2026-12-01',
          totals: { scheduled: '0', paid: '0', remaining: '0', fees: '0' },
        },
      });
    return route.fallback();
  });
  await page.goto('/customers/1?tab=schedule&sale_id=999');
  await expect(page.getByText('This sale does not belong to this customer')).toBeVisible();
  state = 'empty';
  await page.getByRole('button', { name: 'Reset schedule selection' }).click();
  await expect(page.getByText('No accessible payment schedules')).toBeVisible();
  state = 'populated';
  await page.reload();
  await expect(page.getByText('26 records')).toBeVisible();
});
test('schedule table can be focused and scrolled with the keyboard on phones', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await fixtures(page);
  await page.goto('/customers/1?tab=schedule');
  const table = page.getByRole('region', { name: 'Scrollable table records' });
  await table.focus();
  await expect(table).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.clock.runFor(500);
  expect(await table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
});
for (const theme of ['light', 'dark'])
  for (const width of [390, 768, 1280, 1536]) {
    test(`schedule and receipt controls ${theme} ${width}`, async ({ page }) => {
      test.setTimeout(60000);
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript((t) => localStorage.setItem('aero-theme', t), theme);
      await fixtures(page);
      for (const tab of ['schedule', 'receipts']) {
        await page.goto('/customers/1?tab=' + tab);
        await expect(page.locator('table').first()).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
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
        await expect(page).toHaveScreenshot(`customer-${tab}-${theme}-${width}.png`, {
          fullPage: true,
        });
      }
    });
  }
