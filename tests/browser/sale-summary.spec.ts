import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fixtures } from './fixtures';

for (const theme of ['light', 'dark'])
  for (const width of [390, 1440])
    test(`live sale summary ${theme} ${width}`, async ({ page }) => {
      test.setTimeout(60000);
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((t) => localStorage.setItem('aero-theme', t), theme);
      await fixtures(page);
      const sent: any[] = [];
      page.on('request', (r) => {
        if (r.url().endsWith('/sales/preview')) sent.push(r.postDataJSON().application);
      });
      await page.goto('/sales/new');
      await page.getByLabel('Customer', { exact: true }).selectOption('1');
      await page.getByLabel('Available shop', { exact: true }).selectOption('1');
      const summary = page.getByRole('region', { name: 'Sale summary' });
      await page.getByText('Application particulars', { exact: true }).click();
      await page.getByRole('checkbox', { name: 'Use a sale-specific nominee' }).check();
      const schedule = page.getByRole('region', { name: 'Schedule review' });
      await expect(schedule.getByText('Nominee name is required.')).toBeVisible();
      await expect(page.getByText('We couldn’t load this information')).toHaveCount(0);
      await page.getByLabel('Nominee name').fill('Sana Ahmed');
      await expect(summary.getByText('Sana Ahmed')).toBeVisible();
      await page.getByLabel('Nominee CNIC').fill('123');
      await expect(
        page.getByText('Nominee CNIC must be 13 digits written like 42101-1234567-1.').first(),
      ).toBeVisible();
      await page.getByLabel('Nominee CNIC').fill('42101-1234567-1');
      sent.length = 0;
      await page.getByLabel('Nominee relationship').fill('Spouse');
      await expect(summary.getByText('Spouse')).toBeVisible();
      await expect.poll(() => sent.at(-1)?.nominee_override?.relationship).toBe('Spouse');
      await page.getByLabel('Payment method', { exact: true }).selectOption('cheque');
      await page.getByLabel('Payment / cheque reference').fill('CHQ-99881');
      if (width > 900) await expect(summary.getByText('CHQ-99881')).toBeInViewport();
      await expect(summary.getByText('CHQ-99881')).toBeVisible();
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
          .violations,
      ).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({
        path: `artifacts/sale-summary-${theme}-${width}.png`,
        fullPage: width < 900,
      });
    });

test('missing details list stacks inside its box and percentages are short', async ({ page }) => {
  await page.setViewportSize({ width: 1568, height: 900 });
  await fixtures(page);
  await page.route('**/api/v1/sales/pricing', (route) =>
    route.fulfill({
      json: {
        list_price: '9000000',
        net_price: '8100000',
        discount_pct: '10.0000000000000000',
        discount_amount: '900000',
      },
    }),
  );
  await page.route('**/api/v1/sales/preview', (route) =>
    route.fulfill({
      json: {
        list_price: '9000000',
        net_price: '8100000',
        discount_pct: '10.0000000000000000',
        discount_amount: '900000',
        remaining_balance: '7290000',
        preview_token: 'incomplete',
        schedule: [],
        application_checklist: {
          complete: false,
          missing: ['CNIC', 'Mobile number', 'Nationality', 'Postal address', 'Email address'].map(
            (label) => ({ field: label, label, editor: 'customer' }),
          ),
        },
      },
    }),
  );
  await page.goto('/sales/new');
  await page.getByLabel('Customer', { exact: true }).selectOption('1');
  await page.getByLabel('Available shop', { exact: true }).selectOption('1');
  await page.getByRole('checkbox', { name: /Special sale/ }).check();
  const summary = page.getByRole('region', { name: 'Sale summary' });
  await expect(summary.getByText('10% of booking', { exact: true })).toBeVisible();
  const box = page.locator('section.notice');
  await expect(box.getByRole('listitem')).toHaveCount(5);
  expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await box.screenshot({ path: 'artifacts/missing-details.png' });
});
