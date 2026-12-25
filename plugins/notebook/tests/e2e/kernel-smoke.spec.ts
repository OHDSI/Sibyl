import { test, expect } from '@playwright/test'

test('runs a Python cell with the installed Pyodide runtime', async ({ page }) => {
  await page.goto('/tests/e2e/kernel.html')
  const run = page.getByTitle('Run cell (Shift+Enter)')
  await expect(run).toBeEnabled({ timeout: 45000 })
  await run.click()
  await expect(page.getByText('42', { exact: true })).toBeVisible({ timeout: 10000 })
})
