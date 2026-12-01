import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fixtures } from './fixtures';

test('staged sale form generates separate recurring installments and requires a MoM reference', async ({
  page,
}) => {
  await fixtures(page);
  let saved: any;
  await page.route(/\/api\/v1\/sales$/, async (route) => {
    if (route.request().method() === 'POST') {
      saved = route.request().postDataJSON();
      return route.fulfill({ json: { sale_id: 1 } });
    }
    return route.fallback();
  });
  await page.goto('/sales/new');
  await page.getByLabel('Customer', { exact: true }).selectOption('1');
  await page.getByLabel('Available shop', { exact: true }).selectOption('1');
  await page.getByLabel('Allocation due date', { exact: true }).fill('2027-02-10');
  await page.getByLabel('Confirmation due date', { exact: true }).fill('2027-03-10');
  await page.getByLabel('Possession due date', { exact: true }).fill('2029-06-10');
  await page.getByLabel('Booking amount (PKR)', { exact: true }).fill('450000');
  await expect(page.getByLabel('Period in months')).toHaveValue('30');
  await expect(page.getByRole('checkbox', { name: 'Quarterly', exact: true })).toBeChecked();
  await expect(page.getByLabel(/Base price/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add payment group' })).toHaveCount(0);
  await expect(page.getByLabel('Received date')).toHaveCount(0);
  await page.getByLabel('Discount (%)').fill('');
  await expect(page.getByRole('button', { name: 'Create sale and record booking' })).toBeDisabled();
  await page.getByLabel('Discount (%)').fill('10');
  await page.getByLabel('Booking amount (PKR)', { exact: true }).fill('5000000');
  await expect(page.getByText(/Schedule totals/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create sale and record booking' })).toBeDisabled();
  await page.getByLabel('Booking amount (PKR)', { exact: true }).fill('450000');
  await page.getByRole('checkbox', { name: 'Semiannual', exact: true }).check();
  await expect(page.getByText('PKR 49,702.86', { exact: true }).first()).toBeVisible();
  await page.getByRole('combobox', { name: 'Payment method', exact: true }).selectOption('mom');
  await page.getByRole('textbox', { name: 'MoM reference', exact: true }).fill('MOM-123');
  await expect(page.getByText(/booking will remain unpaid/)).toBeVisible();
  for (const checkbox of await page.getByLabel('Not applicable', { exact: true }).all())
    await checkbox.check();
  await page.getByRole('button', { name: 'Create sale and record booking' }).click();
  await expect(page).toHaveURL('/sales/1?created=1');
  expect(saved.plan.period_months).toBe(30);
  expect(saved.plan.recurring).toEqual({ monthly: 36, quarterly: 12.5, semiannual: 12.5 });
  expect(saved.base_price).toBeUndefined();
  expect(saved.payment.received_on).toBeUndefined();
  expect(saved.payment.mode).toBe('mom');
  expect(saved.payment.reference).toBe('MOM-123');
  expect(saved.preview_token).toBeTruthy();
});

test('sale revisions preserve entered values on failure and expose history and PDF versions', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto('/customers/1');
  await page
    .getByRole('button', { name: 'Change discount / payment plan for B-01', exact: true })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByRole('textbox', { name: 'Reason for revision' })
    .fill('Customer agreed new dates');
  await expect(page).toHaveURL(/customers\/1.*edit_sale=1/);
  await dialog.getByLabel('Future payment dates').selectOption('replace');
  await dialog.getByLabel('Period in months').fill('6');
  await dialog.getByRole('checkbox', { name: 'Semiannual', exact: true }).check();
  await dialog.getByLabel('Monthly share of revised price (%)', { exact: true }).fill('20');
  await expect(
    dialog.getByLabel('Monthly share of revised price (%)', { exact: true }),
  ).toHaveValue('20');
  let fail = true;
  await page.route('**/api/v1/sales/1/revisions', (route) =>
    route.fulfill(
      fail
        ? {
            status: 409,
            json: {
              error: {
                code: 'STALE_PREVIEW',
                message: 'Refresh and review the preview before saving.',
              },
            },
          }
        : { json: { version: 2 } },
    ),
  );
  await dialog.getByRole('button', { name: 'Confirm discount and schedule revision' }).click();
  await expect(dialog.getByRole('textbox', { name: 'Reason for revision' })).toHaveValue(
    'Customer agreed new dates',
  );
  await expect(dialog.getByText(/Refresh and review/)).toBeVisible();
  fail = false;
  await dialog.getByRole('button', { name: 'Confirm discount and schedule revision' }).click();
  await expect(dialog).not.toBeVisible();
  await page.goto('/sales/1');
  await page.getByRole('tab', { name: 'Price / schedule history' }).click();
  await page.getByText(/Version 1/).click();
  await expect(page.locator('a[href*="version=1"]').first()).toBeVisible();
});

test('pending queue confirms bank payments only after a financial preview', async ({ page }) => {
  await fixtures(page);
  let confirmed = false;
  await page.route(/\/api\/v1\/receipts(?:\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 7,
            sale_id: 1,
            customer: 'Ahmed Traders',
            shop_no: 'B-01',
            received_on: '2026-11-29',
            amount: '100000',
            mode: 'bank',
            cheque_status: 'na',
            confirmation_status: confirmed ? 'confirmed' : 'pending',
            is_reversed: false,
            unallocated: '0',
          },
        ],
        total: 1,
        page: 1,
        pageSize: 25,
      },
    }),
  );
  await page.route('**/api/v1/receipts/7/confirm', async (route) => {
    expect(route.request().postDataJSON().preview_token).toBeTruthy();
    confirmed = true;
    await route.fulfill({ json: { saved: true } });
  });
  await page.goto('/payments?status=pending');
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('Principal balance after')).toBeVisible();
  await page.getByRole('button', { name: 'Save confirm', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
});

test('rapid plan changes discard stale previews and full booking removes installments', async ({
  page,
}) => {
  await fixtures(page);
  let release!: () => void, started!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = new Promise<void>((resolve) => {
    started = resolve;
  });
  await page.route('**/api/v1/sales/preview', async (route) => {
    const body = route.request().postDataJSON();
    if (body.plan.period_months !== 30) return route.fallback();
    started();
    await gate;
    try {
      await route.fulfill({
        json: {
          list_price: '4500000',
          net_price: '4050000',
          discount_pct: '10',
          remaining_balance: '3600000',
          ordinary_installment: '999',
          larger_installment: '0',
          preview_token: 'stale',
          schedule: [],
        },
      });
    } catch {
      /* Superseded request may already be aborted. */
    }
  });
  await page.goto('/sales/new');
  await expect(page.getByText('Choose a customer and shop to start.')).toBeVisible();
  await expect(page.getByText('PKR 0', { exact: true })).toHaveCount(0);
  await page.getByLabel('Customer', { exact: true }).selectOption('1');
  await page.getByLabel('Available shop', { exact: true }).selectOption('1');
  await page.getByLabel('Allocation due date', { exact: true }).fill('2027-02-10');
  await page.getByLabel('Confirmation due date', { exact: true }).fill('2027-03-10');
  await page.getByLabel('Possession due date', { exact: true }).fill('2029-06-10');
  await page.getByLabel('Booking amount (PKR)', { exact: true }).fill('450000');
  try {
    await first;
    await expect(
      page.getByRole('button', { name: 'Create sale and record booking' }),
    ).toBeDisabled();
    await page.getByLabel('Period in months').fill('6');
    await page.getByRole('checkbox', { name: 'Semiannual', exact: true }).check();
    await expect(page.getByText('14 records', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Create sale and record booking' }),
    ).toBeEnabled();
  } finally {
    release();
  }
  await expect(page.getByText('PKR 999', { exact: true })).toHaveCount(0);
  await page.getByLabel('Booking amount (PKR)', { exact: true }).fill('4050000');
  await expect(page.getByLabel('Period in months')).toBeDisabled();
  await expect(page.getByText('1 records', { exact: true })).toBeVisible();
  await expect(page.getByText('Ordinary installment', { exact: true })).toHaveCount(0);
});

for (const theme of ['light', 'dark'])
  for (const width of [390, 768, 1280, 1536]) {
    test(`flexible plan and confirmation states ${theme} ${width}`, async ({ page }) => {
      test.setTimeout(60000);
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript((t) => localStorage.setItem('aero-theme', t), theme);
      await fixtures(page);
      await page.goto('/sales/new');
      await page.getByLabel('Customer', { exact: true }).selectOption('1');
      await page.getByLabel('Available shop', { exact: true }).selectOption('1');
      await page.getByLabel('Allocation due date', { exact: true }).fill('2027-02-10');
      await page.getByLabel('Confirmation due date', { exact: true }).fill('2027-03-10');
      await page.getByLabel('Possession due date', { exact: true }).fill('2029-06-10');
      await page.getByLabel('Booking amount (PKR)', { exact: true }).fill('450000');
      await expect(
        page.getByRole('button', { name: 'Create sale and record booking' }),
      ).toBeEnabled();
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(page).toHaveScreenshot(`flexible-plan-${theme}-${width}.png`, {
        fullPage: true,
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
      await page.goto('/sales/1');
      await page.getByRole('link', { name: 'Change discount / payment plan', exact: true }).click();
      await page
        .getByRole('dialog')
        .getByLabel('Reason for revision')
        .fill('Review the revised customer discount');
      await page.getByRole('dialog').getByLabel('Discount (%)').fill('5');
      await expect(
        page.getByRole('dialog').getByText('Revised future schedule', { exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveScreenshot(
        `revision-dialog-${theme}-${width}.png`,
      );
      expect(
        (
          await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
      await page.keyboard.press('Escape');
    });
  }
