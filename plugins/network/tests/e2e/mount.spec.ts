import { test, expect } from '@playwright/test';
test.beforeEach(async ({ page }) => { await page.route("**/execution/capabilities", route => route.fulfill({ status: 404 })); });

test('session-backed plugin lists studies from the site proxy', async ({ page }) => {
  await page.route('**/network-api/studies', route => route.fulfill({
    json: [{ studyId: 's1', name: 'Synthetic cohort', version: '1.0' }],
  }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Studies to execute' })).toBeVisible();
  await expect(page.getByText('Synthetic cohort', { exact: true })).toBeVisible();
  await page.getByLabel('CDM schema').fill('');
  await expect(page.getByRole('button', { name: 'Run & submit' })).toBeDisabled();
});

test('recovers both study actions after a single failed catalog request', async ({ page }) => {
  let attempts = 0;
  await page.route('**/network-api/studies', route => ++attempts === 1
    ? route.fulfill({ status: 503 })
    : route.fulfill({ json: [{ studyId: 'demo', name: 'Trial', version: '1' }] }));
  await page.goto('/');
  const retry = page.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  await page.screenshot({ path: 'atlas-snapshots/network-recovery.png', animations: 'disabled' });
  await retry.press('Enter');
  await expect(page.getByRole('row').filter({ hasText: 'Trial' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Submit results' })).toBeVisible();
  expect(attempts).toBe(2);
});
