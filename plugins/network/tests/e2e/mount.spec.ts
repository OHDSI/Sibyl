import { test, expect } from '@playwright/test';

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
