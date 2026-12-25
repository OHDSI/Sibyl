import { test, expect } from '@playwright/test'

test('edits the demo notebook and undoes an added cell without a kernel download', async ({ page }) => {
  await page.route('https://**', route => route.abort())
  await page.goto('/')
  const editors = page.locator('.cm-editor')
  await expect(editors).toHaveCount(2)
  await page.getByRole('button', { name: 'Add Cell' }).click()
  await page.getByText('Python Cell', { exact: true }).click()
  await expect(editors).toHaveCount(3)
  await page.getByTitle('Undo (Ctrl+Z)').click()
  await expect(editors).toHaveCount(2)
})
