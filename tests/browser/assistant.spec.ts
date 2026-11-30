import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fixtures } from './fixtures';
async function assistant(page: Page, mode: 'ready' | 'disabled' | 'error' | 'slow' = 'ready') {
  await fixtures(page);
  const submitted: unknown[] = [];
  await page.route('**/api/v1/assistant**', async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (request.method() === 'DELETE') return route.fulfill({ json: { cleared: true } });
    if (path === '/api/v1/assistant')
      return route.fulfill({
        json: {
          available: mode !== 'disabled',
          remaining: 99,
          dailyLimit: 100,
          reason: 'Aero Assistant is not configured yet.',
        },
      });
    if (path.endsWith('/conversations'))
      return route.fulfill({ status: 201, json: { id: '00000000-0000-4000-8000-000000000001' } });
    submitted.push(request.postDataJSON());
    if (mode === 'slow') {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    const events =
      mode === 'error'
        ? [
            {
              type: 'error',
              code: 'AI_PROVIDER_LIMIT',
              message: 'Groq is busy. Please try later.',
              requestId: 'test-request',
            },
          ]
        : [
            { type: 'progress', message: 'Checking permitted records…' },
            {
              type: 'delta',
              text: '### Your recovery overview\n\nThe outstanding **principal** is separate from fees. [S1] [S999]\n\n[Untrusted link](https://example.test)\n<script>alert(1)</script>\n\n- Open the source record to verify details.',
            },
            {
              type: 'done',
              facts: [
                { label: 'Principal balance', value: '3050000.00', money: true, sourceId: 'S1' },
                { label: 'Outstanding fees', value: '19125.00', money: true, sourceId: 'S1' },
              ],
              sources: [{ id: 'S1', label: 'Sale #1 · B-01', href: '/sales/1' }],
              retrievedAt: '2026-11-30T04:00:00Z',
              scope: 'Only permitted sales · selected floor/type',
              remaining: 99,
            },
          ];
    await route
      .fulfill({
        contentType: 'text/event-stream',
        body: events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join(''),
      })
      .catch(() => {});
  });
  return submitted;
}
test('assistant sources, safe markdown, explicit context, close/reopen and new chat', async ({
  page,
}) => {
  const submitted = await assistant(page);
  await page.goto('/?floor_id=1&status=overdue');
  await page.getByRole('button', { name: 'Ask Aero', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Aero Assistant' })).toBeVisible();
  await dialog.getByLabel('Use current dashboard filters').check();
  await dialog.getByLabel('Ask Aero a question').fill('Explain the balance');
  await dialog.getByRole('button', { name: 'Send question' }).click();
  await expect(dialog.getByRole('heading', { name: 'Your recovery overview' })).toBeVisible();
  await expect(dialog.getByText('PKR 3,050,000')).toBeVisible();
  expect(submitted[0]).toMatchObject({
    context: { kind: 'dashboard', floor_id: 1, status: 'overdue' },
  });
  await expect(dialog.locator('a[href="https://example.test"]')).toHaveCount(0);
  await expect(dialog.locator('script')).toHaveCount(0);
  await expect(dialog.getByText('[S999]', { exact: false })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask Aero', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Ask Aero', exact: true }).click();
  await expect(dialog.getByText('Your recovery overview')).toBeVisible();
  await dialog.getByRole('link', { name: '[S1] Sale #1 · B-01' }).click();
  await expect(page).toHaveURL(/\/sales\/1$/);
  await page.getByRole('button', { name: 'Ask Aero', exact: true }).click();
  await expect(dialog.getByText('Your recovery overview')).toBeVisible();
  await dialog.getByRole('button', { name: 'New chat', exact: true }).click();
  await expect(dialog.getByText('Your recovery overview')).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: 'Ask Aero', exact: true }).click();
  await expect(dialog.getByText('Your recovery overview')).toHaveCount(0);
});
test('disabled assistant leaves dashboard usable and explains its state', async ({ page }) => {
  await assistant(page, 'disabled');
  await page.goto('/');
  await page.getByRole('button', { name: 'Ask Aero', exact: true }).click();
  await expect(
    page.getByRole('dialog').getByText('Aero Assistant is not configured yet.'),
  ).toBeVisible();
  await expect(page.getByLabel('Ask Aero a question')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Recovery dashboard' })).toBeVisible();
});
test('provider errors are recoverable and stopping an answer enables retry', async ({ page }) => {
  await assistant(page, 'error');
  await page.goto('/');
  await page.getByRole('button', { name: 'Ask Aero', exact: true }).click();
  await page.getByLabel('Ask Aero a question').fill('Explain balances');
  await page.getByRole('button', { name: 'Send question' }).click();
  await expect(page.getByRole('dialog').getByText('Groq is busy. Please try later.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeEnabled();
});
test('stop cancels a pending answer', async ({ page }) => {
  await assistant(page, 'slow');
  await page.goto('/');
  await page.getByRole('button', { name: 'Ask Aero', exact: true }).click();
  await page.getByLabel('Ask Aero a question').fill('Explain balances');
  await page.getByRole('button', { name: 'Send question' }).click();
  await page.getByRole('button', { name: 'Stop answer' }).click();
  await expect(page.getByRole('dialog').getByText('Answer stopped. You can retry.')).toBeVisible();
});
test('assistant and sale previews do not overlap', async ({ page }) => {
  await assistant(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Preview sale B-01' }).click();
  await expect(page.getByRole('heading', { name: 'Sale overview' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Ask Aero', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Sale overview' })).toHaveCount(0);
});
for (const theme of ['light', 'dark'])
  for (const width of [390, 768, 1280, 1536]) {
    test(`assistant visual ${theme} ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript((t) => localStorage.setItem('aero-theme', t), theme);
      await assistant(page);
      await page.goto('/');
      await page.getByRole('button', { name: 'Ask Aero', exact: true }).click();
      await page.evaluate(() => document.fonts.ready);
      await expect(
        page.getByRole('dialog').getByRole('heading', { name: 'Aero Assistant' }),
      ).toBeVisible();
      await expect(page).toHaveScreenshot(`assistant-empty-${theme}-${width}.png`);
      await page.getByLabel('Ask Aero a question').fill('Summarize my recovery');
      await page.getByRole('button', { name: 'Send question' }).click();
      await expect(page.getByRole('dialog').getByText('PKR 3,050,000')).toBeVisible();
      await expect(
        page.getByRole('dialog').getByRole('heading', { name: 'Your recovery overview' }),
      ).toBeVisible();
      await expect(page).toHaveScreenshot(`assistant-answer-${theme}-${width}.png`, {
        maxDiffPixelRatio: 0,
      });
      const result = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(result.violations).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    });
  }
