import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fixtures } from './fixtures';

for (const theme of ['light', 'dark'])
  for (const width of [390, 768, 1280, 1536]) {
    test(`dashboard asynchronous states ${theme} ${width}`, async ({ page }) => {
      // Three full-page screenshots plus accessibility analysis at desktop sizes.
      test.setTimeout(60000);
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript((t) => localStorage.setItem('aero-theme', t), theme);
      await fixtures(page);
      let mode: 'loading' | 'empty' | 'error' = 'loading';
      let release!: () => void;
      const ready = new Promise<void>((r) => {
        release = r;
      });
      await page.route('**/api/v1/recovery/dashboard*', async (route) => {
        if (mode === 'loading') await ready;
        if (mode === 'error')
          return route.fulfill({
            status: 503,
            json: {
              error: {
                code: 'DATABASE_UNAVAILABLE',
                message: 'The database is temporarily unavailable',
                requestId: 'test-reference',
              },
            },
          });
        return route.fulfill({
          json: {
            totals: {
              sales: 0,
              sale_value: '0.00',
              received: '0.00',
              balance: '0.00',
              overdue_amount: '0.00',
              pending_amount: '0.00',
              late_fees: '0.00',
            },
            by_status: {},
            by_floor: [],
            by_type: [],
          },
        });
      });
      await page.route('**/api/v1/recovery/alerts*', (route) =>
        route.fulfill({
          json: {
            overdue: { total: 0, items: [] },
            pending: { total: 0, items: [] },
            complete: { total: 0, items: [] },
          },
        }),
      );
      await page.route(/\/api\/v1\/sales(?:\?.*)?$/, (route) =>
        route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 25 } }),
      );
      await page.route('**/api/v1/recovery/insights*', (route) =>
        route.fulfill({ json: { as_of: '2026-11-29', ageing: [], upcoming: [], collections: [] } }),
      );
      await page.goto('/');
      // Do not confuse the authentication/route fallback with the dashboard's
      // deliberately held financial request. Wait for independent stock data too.
      await expect(
        page.getByRole('heading', { name: 'Recovery dashboard', exact: true }),
      ).toBeVisible();
      await expect(page.getByText('25 of 40 shops sold', { exact: true })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(
        page.getByRole('status', { name: 'Loading', exact: true }).first(),
      ).toBeVisible();
      await expect(page).toHaveScreenshot(`dashboard-loading-${theme}-${width}.png`, {
        fullPage: true,
      });
      mode = 'empty';
      release();
      await expect(page.getByText('No overdue property payments in this selection.')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'No sales yet' })).toBeVisible();
      await expect(page).toHaveScreenshot(`dashboard-empty-${theme}-${width}.png`, {
        fullPage: true,
      });
      mode = 'error';
      await page.reload();
      await expect(page.getByText('The database is temporarily unavailable')).toBeVisible();
      await expect(page).toHaveScreenshot(`dashboard-error-${theme}-${width}.png`, {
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
    });
    test(`assistant asynchronous states ${theme} ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript((t) => localStorage.setItem('aero-theme', t), theme);
      await fixtures(page);
      let release!: () => void;
      const ready = new Promise<void>((r) => {
        release = r;
      });
      await page.route('**/api/v1/assistant**', async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (route.request().method() === 'DELETE')
          return route.fulfill({ json: { cleared: true } });
        if (path === '/api/v1/assistant')
          return route.fulfill({ json: { available: true, dailyLimit: 100, remaining: 99 } });
        if (path.endsWith('/conversations'))
          return route.fulfill({
            status: 201,
            json: { id: '00000000-0000-4000-8000-000000000001' },
          });
        await ready;
        await route
          .fulfill({
            contentType: 'text/event-stream',
            body:
              'data: ' +
              JSON.stringify({
                type: 'error',
                code: 'AI_PROVIDER_LIMIT',
                message: 'Groq is busy or its usage limit has been reached. Please try later.',
                requestId: 'test-reference',
              }) +
              '\n\n',
          })
          .catch(() => {});
      });
      await page.goto('/');
      await page.getByRole('button', { name: 'Ask Aero', exact: true }).click();
      await page.getByLabel('Ask Aero a question').fill('Summarize the balances');
      await page.getByRole('button', { name: 'Send question' }).click();
      await expect(page.getByRole('button', { name: 'Stop answer' })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`assistant-loading-${theme}-${width}.png`);
      release();
      await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeEnabled();
      await expect(page).toHaveScreenshot(`assistant-error-${theme}-${width}.png`);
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
    });
  }
