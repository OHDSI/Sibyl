import { test, expect, openNotebook } from './fixtures'

test('adds and undoes a Python cell without changing the original', async ({ page }) => {
  await openNotebook(page, 'seeded')
  const editors = page.locator('.cm-editor')
  await expect(editors).toHaveCount(1)
  await page.getByRole('button', { name: 'Add Cell' }).click()
  const python = page.getByText('Python Cell', { exact: true })
  await expect(python).toBeVisible()
  await page.screenshot({ path: 'atlas-snapshots/cell-menu.png', animations: 'disabled' })
  await python.click()
  await expect(editors).toHaveCount(2)
  await page.getByTitle('Undo (Ctrl+Z)').click()
  await expect(editors).toHaveCount(1)
  await expect(editors.first()).toContainText('print(6 * 7)')
})
