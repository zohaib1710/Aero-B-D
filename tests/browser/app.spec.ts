import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fixtures } from './fixtures';

test('tenant sale form shows its fixed automatic discount and restores manual discounts for others', async ({
  page,
}) => {
  await fixtures(page, { tenant: true });
  await page.goto('/sales/new');
  await page.getByLabel('Customer', { exact: true }).selectOption('4');
  await page.getByLabel('Available shop', { exact: true }).selectOption('1');
  await page.getByLabel('Allocation due date', { exact: true }).fill('2027-02-10');
  await page.getByLabel('Confirmation due date', { exact: true }).fill('2027-03-10');
  await page.getByLabel('Possession due date', { exact: true }).fill('2029-06-10');
  await expect(page.getByText(/Fixed, preapproved Tanant/)).toBeVisible();
  await expect(page.getByLabel('Discount (%)')).toHaveAttribute('readonly', '');
  await page.getByLabel('Booking amount (PKR)', { exact: true }).fill('450000');
  await expect(page.getByText('PKR 1,350,000', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create sale and record booking' })).toBeEnabled();
  await page.getByLabel('Available shop', { exact: true }).selectOption('2');
  await expect(page.getByText(/Tenant sales are not allowed on 2nd Floor/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create sale and record booking' })).toBeDisabled();
  await page.getByLabel('Customer', { exact: true }).selectOption('1');
  await expect(page.getByLabel('Discount (%)')).toBeVisible();
});
test('staff login form and company branding', async ({ page }) => {
  await fixtures(page, { guest: true });
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Aero Group logo' })).toBeVisible();
  await page.getByLabel('Email address').fill('sara@example.test');
  await page.getByLabel('Password', { exact: true }).fill('staff-test-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Recovery dashboard' })).toBeVisible();
});

test('dashboard filters, quick preview and customer profile navigation', async ({ page }) => {
  await fixtures(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Recovery dashboard' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ahmed Traders', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Preview sale B-01' }).click();
  await expect(page.getByRole('heading', { name: 'Sale overview' })).toBeVisible();
  await page.getByRole('link', { name: 'View customer profile' }).click();
  await expect(
    page.getByRole('heading', { name: 'Ahmed Traders', exact: true, level: 1 }),
  ).toBeVisible();
  await page.getByRole('tab', { name: 'Receipts', exact: true }).click();
  await expect(page.getByText('450,000', { exact: false }).first()).toBeVisible();
  await page.goto('/');
  await page.getByLabel('Filter by status').selectOption('pending');
  await expect(page.getByRole('link', { name: 'Ahmed Traders', exact: true })).not.toBeVisible();
  await expect(page.getByRole('link', { name: 'Bilal Electronics', exact: true })).toBeVisible();
});
test('simple payment visuals show amounts without hover and dashboard-wide filters', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto('/');
  for (const name of ['Property payments collected', 'Overdue payments', 'Payments due next'])
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page.locator('.recharts-wrapper')).toHaveCount(0);
  await expect(
    page.getByRole('progressbar', { name: 'Property payments collected' }),
  ).toHaveAttribute('aria-valuenow', '52.29');
  await expect(
    page.locator('.comparison-list').getByText('PKR 5,250,000', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('31–60 days late', { exact: true })).toBeVisible();
  const filters = page.getByRole('region', { name: 'Dashboard filters' });
  const overview = page.getByRole('region', { name: 'Financial overview' });
  expect((await filters.boundingBox())!.y).toBeLessThan((await overview.boundingBox())!.y);
  await page.locator('.ledger-statuses').getByRole('button', { name: '1 Pending' }).click();
  await expect(page).toHaveURL(/status=pending/);
  await expect(filters.getByText('1 matching sale', { exact: true })).toBeVisible();
  await expect(overview.getByText('PKR 9,450,000', { exact: true })).toBeVisible();
  await expect(
    page.locator('.visual-total').getByText('PKR 1,050,000', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('No overdue property payments in this selection.')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Overdue alerts', exact: true }),
  ).not.toBeVisible();
  await page.getByText('Sales distribution by floor and customer type', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Recovery by floor' })).toBeVisible();
});

test('top filters combine, clear, restore from URL, and preserve sorting and page size', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto('/?page=3&pageSize=1&sort=balance&direction=desc');
  await page.getByLabel('Filter by floor').selectOption('2');
  await expect(page).not.toHaveURL(/[?&]page=/);
  await expect(
    page
      .getByRole('region', { name: 'Dashboard filters' })
      .getByText('1 matching sale', { exact: true }),
  ).toBeVisible();
  await page.getByLabel('Filter by customer type').selectOption('2');
  await page.getByLabel('Filter by status').selectOption('pending');
  await page.getByLabel('Search', { exact: true }).fill('0300-1000002');
  await expect(page).toHaveURL(/q=0300-1000002/);
  await expect(page.getByRole('link', { name: 'Bilal Electronics', exact: true })).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: 'Financial overview' })
      .getByText('PKR 9,450,000', { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Filter by floor')).toHaveValue('2');
  await expect(page.getByLabel('Search', { exact: true })).toHaveValue('0300-1000002');
  await page.getByRole('button', { name: 'Remove Floor: Ground' }).click();
  await expect(page).not.toHaveURL(/floor_id=/);
  await page.goBack();
  await expect(page.getByLabel('Filter by floor')).toHaveValue('2');
  await page.goForward();
  await expect(page.getByLabel('Filter by floor')).toHaveValue('');
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect(page).toHaveURL(/pageSize=1/);
  await expect(page).toHaveURL(/sort=balance/);
  await expect(page).not.toHaveURL(/floor_id=|type_id=|status=|[?&]q=|[?&]page=/);
  await expect(
    page
      .getByRole('region', { name: 'Dashboard filters' })
      .getByText('3 matching sales', { exact: true }),
  ).toBeVisible();
  await page.getByLabel('Filter by floor').selectOption('1');
  await page.getByLabel('Filter by customer type').selectOption('2');
  await expect(
    page
      .getByRole('region', { name: 'Dashboard filters' })
      .getByText('0 matching sales', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Financial overview' }).getByText('PKR 0', { exact: true }),
  ).toHaveCount(5);
  await expect(
    page.getByLabel('Filter by floor').getByRole('option', { name: 'Ground' }),
  ).toHaveCount(1);
  await page.goto('/?status=invalid&floor_id=-1');
  await expect(
    page.getByText(
      'A dashboard filter is invalid. Clear filters above and choose a valid selection.',
    ),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect(
    page
      .getByRole('region', { name: 'Dashboard filters' })
      .getByText('3 matching sales', { exact: true }),
  ).toBeVisible();
});

test('breakdown shortcuts update category and status atomically and Sales shares the filters', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto('/');
  await page.getByText('Sales distribution by floor and customer type', { exact: true }).click();
  await page.getByRole('button', { name: 'Filter Basement: Overdue', exact: true }).click();
  await expect(page).toHaveURL(/floor_id=1/);
  await expect(page).toHaveURL(/status=overdue/);
  await expect(
    page
      .getByRole('region', { name: 'Dashboard filters' })
      .getByText('1 matching sale', { exact: true }),
  ).toBeVisible();
  await page.goto('/sales?status=pending&type_id=2');
  await expect(page.getByRole('link', { name: 'Bilal Electronics', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Financial overview' })).toHaveCount(0);
  await page.getByLabel('Filter by status').selectOption('overdue');
  await expect(
    page
      .getByRole('region', { name: 'Dashboard filters' })
      .getByText('0 matching sales', { exact: true }),
  ).toBeVisible();
});

test('rapid filter changes ignore superseded totals and recover from a failed refresh', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto('/');
  let release!: () => void, started!: () => void, settled!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = new Promise<void>((resolve) => {
    started = resolve;
  });
  const finished = new Promise<void>((resolve) => {
    settled = resolve;
  });
  await page.route('**/api/v1/recovery/dashboard?floor_id=1', async (route) => {
    started();
    await gate;
    try {
      await route.fulfill({
        json: {
          totals: {
            sales: 0,
            sale_value: '0',
            received: '0',
            balance: '0',
            overdue_amount: '0',
            pending_amount: '0',
            late_fees: '0',
          },
          by_status: {},
          by_floor: [],
          by_type: [],
        },
      });
    } catch {
    } finally {
      settled();
    }
  });
  await page.getByLabel('Filter by floor').selectOption('1');
  await first;
  await page.getByLabel('Filter by floor').selectOption('2');
  const overview = page.getByRole('region', { name: 'Financial overview' });
  try {
    await expect(overview.getByText('PKR 9,450,000', { exact: true })).toBeVisible();
  } finally {
    release();
  }
  await finished;
  await expect(overview.getByText('PKR 9,450,000', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ahmed Traders', exact: true })).not.toBeVisible();
  let unavailable = true;
  await page.route('**/api/v1/recovery/dashboard?floor_id=2', (route) =>
    unavailable
      ? route.fulfill({
          status: 503,
          json: { error: { code: 'DATABASE_UNAVAILABLE', message: 'Temporarily unavailable' } },
        })
      : route.fallback(),
  );
  await page.reload();
  await expect(page.getByText('Temporarily unavailable', { exact: true })).toBeVisible();
  unavailable = false;
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(overview.getByText('PKR 9,450,000', { exact: true })).toBeVisible();
});

test('sale creation and allocation previews use the live form contracts', async ({ page }) => {
  await fixtures(page);
  await page.goto('/sales/new');
  await page.getByLabel('Customer', { exact: true }).selectOption('1');
  await page.getByLabel('Available shop', { exact: true }).selectOption('1');
  await page.getByLabel('Allocation due date', { exact: true }).fill('2027-02-10');
  await page.getByLabel('Confirmation due date', { exact: true }).fill('2027-03-10');
  await page.getByLabel('Possession due date', { exact: true }).fill('2029-06-10');
  await page.getByLabel('Booking amount (PKR)', { exact: true }).fill('450000');
  await page.getByRole('button', { name: 'Create sale and record booking', exact: true }).click();
  await expect(page).toHaveURL(/\/sales\/1/);
  await page.goto('/payments/new?sale_id=1');
  await page.getByLabel('Amount received (PKR)').fill('100000');
  await expect(page.getByText('Late fee on installment 1')).toBeVisible();
  await page.getByRole('button', { name: 'Record payment' }).click();
  await expect(page).toHaveURL(/tab=receipts/);
});
test('officer navigation and recoverable error state', async ({ page }) => {
  await fixtures(page, { officer: true, error: true });
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Administration', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Payments', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.getByText('The database is temporarily unavailable')).toBeVisible();
});
test('email and simulated reminders show the current message before confirmation', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto('/sales/1');
  await page.getByRole('button', { name: 'Email reminder', exact: true }).click();
  await expect(page.getByRole('dialog').getByText(/Dear Ahmed Traders/)).toBeVisible();
  await expect(page.getByRole('dialog').getByText(/To: accounts@example.test/)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'SMS demo', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('Simulation only — no delivery')).toBeVisible();
});
test('mobile navigation supports keyboard dismissal and remembers the theme', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('aero-theme', 'light'));
  await fixtures(page);
  await page.goto('/');
  const trigger = page.getByRole('button', { name: 'Open navigation' });
  await trigger.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.getByRole('dialog').getByRole('link', { name: 'Customers', exact: true }).click();
  await expect(page).toHaveURL(/\/customers$/);
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  expect(await page.evaluate(() => localStorage.getItem('aero-theme'))).toBe('dark');
  await expect(page.locator('html')).toHaveClass(/dark/);
});
for (const theme of ['light', 'dark'])
  for (const width of [390, 768, 1280, 1536]) {
    test(`dashboard visual ${theme} ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript((t) => localStorage.setItem('aero-theme', t), theme);
      await fixtures(page);
      await page.goto('/');
      await page.evaluate(() => document.fonts.ready);
      await expect(page.getByRole('heading', { name: 'Recovery dashboard' })).toBeVisible();
      await expect(page.locator('.comparison-list').first()).toBeVisible();
      await page.screenshot({
        path: `test-results/dashboard-${theme}-${width}.png`,
        fullPage: true,
      });
      await expect(page).toHaveScreenshot(`dashboard-${theme}-${width}.png`, { fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      if (width === 1280) {
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      }
    });
  }
for (const route of ['/customers/1', '/sales/1'])
  for (const theme of ['light', 'dark'])
    for (const width of [390, 768, 1280, 1536]) {
      test(`profile visual and accessibility ${route} ${theme} ${width}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 1000 });
        await page.addInitScript((t) => localStorage.setItem('aero-theme', t), theme);
        await fixtures(page);
        await page.goto(route);
        await page.evaluate(() => document.fonts.ready);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expect(page.locator('table').first()).toBeVisible();
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(results.violations).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await expect(page).toHaveScreenshot(
          `${route.includes('customers') ? 'customer' : 'sale'}-${theme}${width === 1280 ? '' : `-${width}`}.png`,
          { fullPage: true },
        );
      });
    }
