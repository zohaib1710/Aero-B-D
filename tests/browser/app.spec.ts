import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fixtures } from './fixtures';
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
test('sale creation and allocation previews use the live form contracts', async ({ page }) => {
  await fixtures(page);
  await page.goto('/sales/new');
  await page.getByLabel('Customer', { exact: true }).selectOption('1');
  await page.getByLabel('Available shop', { exact: true }).selectOption('1');
  await expect(page.getByText('Minimum booking', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Create sale', exact: true }).click();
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
      await expect(page.locator('.recharts-bar').first()).toBeVisible();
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
