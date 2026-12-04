import { test, expect } from '@playwright/test';
import { fixtures } from './fixtures';

test('sale preview shows normalized percentages and recovers from a failed request without losing the draft', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/sales/pricing', (route) =>
    route.fulfill({
      json: {
        list_price: '4500000',
        net_price: '4050000',
        discount_pct: '10.0000000000000000',
        percentage_discount_amount: '450000',
        additional_discount_amount: '0',
        discount_amount: '450000',
        corner_premium_amount: '0',
        road_facing_amount: '0',
      },
    }),
  );
  let failed = true;
  await page.route('**/api/v1/sales/preview', (route) =>
    failed
      ? route.fulfill({
          status: 500,
          json: { error: { code: 'INTERNAL_ERROR', message: 'Preview temporarily unavailable' } },
        })
      : route.fallback(),
  );
  await page.goto('/sales/new');
  await page.getByLabel('Customer', { exact: true }).selectOption('1');
  await page.getByLabel('Available shop', { exact: true }).selectOption('1');
  await page.getByLabel('Allocation due date', { exact: true }).fill('2027-02-10');
  await page.getByLabel('Confirmation due date', { exact: true }).fill('2027-03-10');
  await page.getByLabel('Possession due date', { exact: true }).fill('2029-06-10');
  await expect(
    page.getByText('Of the booking amount. Rounded to the nearest 0.5%. Applied: 10%.', {
      exact: true,
    }),
  ).toBeVisible();
  const panel = page.getByRole('region', { name: 'Schedule review' });
  await expect(panel.getByText('Preview temporarily unavailable')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Create sale and record booking', exact: true }),
  ).toBeDisabled();
  failed = false;
  await panel.getByRole('button', { name: 'Try again' }).click();
  await expect(panel.locator('table')).toBeVisible();
  await expect(panel.getByText('Preview temporarily unavailable')).not.toBeVisible();
  await expect(page.getByLabel('Customer', { exact: true })).toHaveValue('1');
  await expect(page.getByLabel('Discount (%)', { exact: true })).toHaveValue('10');
  await expect(page.getByLabel('Allocation due date', { exact: true })).toHaveValue('2027-02-10');
});

test('backdated sales retain exact amount discounts and require an entry reason', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto('/sales/new');
  await page.getByLabel('Customer', { exact: true }).selectOption('1');
  await page.getByLabel('Available shop', { exact: true }).selectOption('1');
  await page.getByLabel('Booking date', { exact: true }).fill('2026-08-15');
  await expect(
    page.getByLabel('Historical rate per square foot (PKR)', { exact: true }),
  ).toBeVisible();
  await page.getByLabel('Discount (%)', { exact: true }).fill('10.25');
  await page.getByLabel('Additional discount (PKR)', { exact: true }).fill('27000');
  await expect(page.getByLabel('Discount (%)', { exact: true })).toHaveValue('10.5');
  await page.getByLabel('Allocation due date', { exact: true }).fill('2026-09-10');
  await page.getByLabel('Confirmation due date', { exact: true }).fill('2026-10-10');
  await page.getByLabel('Possession due date', { exact: true }).fill('2029-06-10');
  const create = page.getByRole('button', { name: 'Create sale and record booking', exact: true });
  await expect(create).toBeDisabled();
  await page
    .getByLabel('Reason for past booking date', { exact: true })
    .fill('Original signed booking entered today');
  await expect(create).toBeEnabled();
  await expect(page.getByLabel('Additional discount (PKR)', { exact: true })).toHaveValue('27000');
});

test('sale documents distinguish unpublished drafts and issued versions', async ({ page }) => {
  await fixtures(page);
  let published = false,
    issued = false;
  await page.route('**/api/v1/terms', (r) =>
    r.fulfill({ json: { published: published ? { id: 2 } : null } }),
  );
  await page.route(/\/api\/v1\/sales\/1\/documents(?:\?.*)?$/, async (r) => {
    if (r.request().method() === 'POST') {
      expect(r.request().postDataJSON().expected_version).toBe(1);
      issued = true;
      return r.fulfill({ status: 201, json: { id: 12, version: 1 } });
    }
    return r.fulfill({
      json: {
        items: issued
          ? [
              {
                id: 12,
                version: 1,
                sale_revision: 1,
                terms_id: 2,
                created_at: '2026-11-29T07:00:00Z',
              },
            ]
          : [],
        total: issued ? 1 : 0,
        page: 1,
        pageSize: 25,
      },
    });
  });
  await page.goto('/sales/1?tab=documents');
  await expect(page.getByText(/Terms have not been published/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Issue application packet' })).toBeDisabled();
  await expect(page.locator('a[href*="sale-agreement"]').first()).toBeVisible();
  published = true;
  await page.reload();
  await page.getByRole('button', { name: 'Issue application packet' }).click();
  await expect(page.locator('a[href*="document_id=12"]').first()).toBeVisible();
});

test('admin construction requires a reviewed impact before recording', async ({ page }) => {
  await fixtures(page);
  await page.route('**/api/v1/auth/me', (r) =>
    r.fulfill({
      json: {
        user: { id: 1, name: 'Admin', email: 'admin@example.test', role: 'admin', active: true },
      },
    }),
  );
  await page.route('**/api/v1/construction/events*', (r) =>
    r.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 25 } }),
  );
  await page.route('**/api/v1/construction/preview', (r) =>
    r.fulfill({
      json: {
        affected: [{ sale_id: 1, shop_no: 'B-01', due_date: '2026-11-29', previous_version: 1 }],
        preview_token: 'reviewed',
      },
    }),
  );
  await page.goto('/administration');
  await page.getByRole('tab', { name: 'Construction', exact: true }).click();
  await page.getByLabel('Floor', { exact: true }).selectOption('1');
  await page.getByLabel('Reason', { exact: true }).fill('Floor work started');
  await expect(page.getByRole('cell', { name: 'B-01', exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Confirm work-start event', exact: true }),
  ).toBeEnabled();
});
