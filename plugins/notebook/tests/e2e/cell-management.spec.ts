import { test, expect, openNotebook, addCell, editCode, editMarkdown } from './fixtures'

for (const language of ['Python', 'R'] as const) {
  test('creates the first ' + language + ' code cell', async ({ page }) => {
    await openNotebook(page, 'empty')
    await page.getByRole('button', { name: language, exact: true }).click()
    await expect(page.locator('.cm-content')).toBeEditable()
    await expect(page.getByRole('button', { name: language, exact: true })).toHaveCount(2)
    await expect(page.getByTitle('Run cell (Shift+Enter)')).toBeDisabled()
  })
}

test('creates and renders Markdown without a code cell', async ({ page }) => {
  await openNotebook(page, 'empty')
  await page.getByRole('button', { name: 'Markdown', exact: true }).click()
  await editMarkdown(page, '# Study notes')
  await expect(page.getByRole('heading', { name: 'Study notes' })).toBeVisible()
  await expect(page.getByTitle('Run cell (Shift+Enter)')).toHaveCount(0)
})

test('adds several cells in order and moves the R cell up', async ({ page }) => {
  await openNotebook(page, 'seeded')
  await addCell(page, 'R')
  await editCode(page, 'mean(1:5)', 1)
  await addCell(page, 'Markdown')
  await editMarkdown(page, 'Results')
  await expect(page.locator('.cm-content')).toHaveText(['print(6 * 7)', 'mean(1:5)'])
  await page.getByTitle('Move up').nth(1).click()
  await expect(page.locator('.cm-content')).toHaveText(['mean(1:5)', 'print(6 * 7)'])
})

test('keyboard deletion removes the selected cell', async ({ page }) => {
  await openNotebook(page, 'empty')
  await page.getByRole('button', { name: 'Python', exact: true }).click()
  await expect(page.locator('.cm-content')).toBeVisible()
  await page.keyboard.press('Delete')
  await expect(page.getByText('Start your notebook')).toBeVisible()
  await expect(page.locator('.cm-content')).toHaveCount(0)
})

test('arrow keys move selection between Python and R cells', async ({ page }) => {
  await openNotebook(page, 'mixed')
  await page.getByText('[1]', { exact: true }).click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Delete')
  await expect(page.locator('.cm-content')).toHaveText(['print(6 * 7)'])
  await page.getByTitle('Undo (Ctrl+Z)').click()
  await page.getByText('[ ]', { exact: true }).click()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Delete')
  await expect(page.locator('.cm-content')).toHaveText(['mean(c(1, 3))'])
})

test('duplicates editable source without copying stale outputs', async ({ page }) => {
  await openNotebook(page, 'seeded')
  await page.getByRole('button', { name: 'Cell actions' }).click()
  await page.getByRole('menuitem', { name: 'Duplicate' }).click()
  await expect(page.locator('.cm-content')).toHaveText(['print(6 * 7)', 'print(6 * 7)'])
  await editCode(page, 'print(43)', 1)
  await expect(page.locator('.cm-content')).toHaveText(['print(6 * 7)', 'print(43)'])
  await expect(page.locator('pre')).toHaveText(['42'])
})

test('read-only cells expose no edit or run actions and ignore shortcuts', async ({ page }) => {
  await openNotebook(page, 'read-only')
  const source = page.locator('.cm-content')
  await expect(source).toHaveAttribute('contenteditable', 'false')
  await page.getByRole('heading', { name: 'Shared results' }).dblclick()
  await page.keyboard.press('Delete')
  await page.keyboard.press('b')
  await page.keyboard.press('Shift+Enter')
  await expect(page.getByRole('heading', { name: 'Shared results' })).toBeVisible()
  await expect(source).toHaveText(['print(6 * 7)'])
  await expect(page.locator('pre')).toHaveText(['42'])
  await expect(page.getByRole('button')).toHaveCount(0)
})
