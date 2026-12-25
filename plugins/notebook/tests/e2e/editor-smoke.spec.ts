import { test, expect, openNotebook } from './fixtures'

test('adds and undoes a Python cell without changing the original', async ({ page }) => {
  await openNotebook(page, 'seeded')
  const editors = page.locator('.cm-editor')
  await expect(editors).toHaveCount(1)
  await page.getByRole('button', { name: 'Add Cell' }).click()
  await page.getByText('Python Cell', { exact: true }).click()
  await expect(editors).toHaveCount(2)
  await page.getByTitle('Undo (Ctrl+Z)').click()
  await expect(editors).toHaveCount(1)
  await expect(editors.first()).toContainText('print(6 * 7)')
})
