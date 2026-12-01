import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fixtures } from './fixtures';
for (const theme of ['light', 'dark'])
  for (const width of [390, 768, 1280, 1536])
    test(`application readiness and receipt fields ${theme} ${width}`, async ({ page }) => {
      test.setTimeout(60000);
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript((t) => localStorage.setItem('aero-theme', t), theme);
      await fixtures(page);
      let complete = false;
      await page.route('**/api/v1/sales/preview', (r) =>
        r.fulfill({
          json: {
            net_price: '4050000',
            list_price: '4500000',
            discount_pct: '10',
            discount_amount: '450000',
            remaining_balance: '3645000',
            preview_token: 'packet-preview',
            schedule: [{ seq: 0, kind: 'booking', due_date: '2026-11-29', amount: '405000' }],
            application_checklist: {
              complete,
              missing: complete
                ? []
                : [
                    { field: 'dimensions', label: 'Shop dimensions', editor: 'inventory' },
                    { field: 'nationality', label: 'Nationality', editor: 'customer' },
                  ],
            },
          },
        }),
      );
      await page.goto('/sales/new');
      await page.getByLabel('Customer', { exact: true }).selectOption('1');
      await page.getByLabel('Available shop', { exact: true }).selectOption('1');
      await page.getByLabel('Allocation due date', { exact: true }).fill('2027-02-10');
      await page.getByLabel('Confirmation due date', { exact: true }).fill('2027-03-10');
      await page.getByLabel('Possession due date', { exact: true }).fill('2029-06-10');
      const create = page.getByRole('button', {
        name: 'Create sale and record booking',
        exact: true,
      });
      await expect(create).toBeDisabled();
      await expect(page.getByText('Shop dimensions', { exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Edit profile', exact: true })).toHaveAttribute(
        'target',
        '_blank',
      );
      await page.getByText('Application particulars', { exact: true }).click();
      await expect(page.getByLabel('Application place', { exact: true })).toHaveValue('Karachi');
      await page.getByLabel('Application place', { exact: true }).fill('Hyderabad');
      complete = true;
      await page.getByRole('button', { name: 'Recheck application details', exact: true }).click();
      await expect(create).toBeEnabled();
      await page.getByLabel('Payment method', { exact: true }).selectOption('bank');
      await expect(create).toBeDisabled();
      await page.getByLabel('Bank', { exact: true }).fill('Test Bank');
      await page.getByLabel('Branch', { exact: true }).fill('Karachi');
      await page.getByLabel('Instrument date', { exact: true }).fill('2026-11-28');
      await expect(create).toBeEnabled();
      await page.getByLabel('Payment method', { exact: true }).selectOption('cash');
      await expect(page.getByLabel('Bank', { exact: true })).toBeHidden();
      await expect(page.getByLabel('On account of', { exact: true })).toHaveValue('Booking');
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
      await page.screenshot({
        path: `artifacts/application-form-${theme}-${width}.png`,
        fullPage: true,
      });
      await page.goto('/customers/1');
      await page.getByRole('button', { name: 'Edit customer', exact: true }).click();
      await expect(page.getByLabel('Nationality', { exact: true })).toBeVisible();
      await expect(
        page.getByLabel('Postal address is the same as residential address', { exact: true }),
      ).toBeVisible();
      expect(
        (
          await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
      await page.screenshot({
        path: `artifacts/application-profile-${theme}-${width}.png`,
        fullPage: true,
      });
    });
