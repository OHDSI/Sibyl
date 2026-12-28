import { test, expect, openNotebook, addCell, editCode, editMarkdown, saveNotebook } from './fixtures'

test('downloads a valid empty notebook', async ({ page }) => {
  await openNotebook(page, 'empty')
  await expect(page.getByText('Start your notebook')).toBeVisible()
  const { data } = await saveNotebook(page)
  expect(data.cells).toEqual([])
})

test('New clears both source and outputs and permits adding a different language', async ({ page }) => {
  await openNotebook(page, 'seeded')
  await expect(page.locator('pre')).toHaveText('42')
  await page.getByRole('button', { name: 'New' }).click()
  await expect(page.getByText('Start your notebook')).toBeVisible()
  await expect(page.locator('pre')).toHaveCount(0)
  await page.getByRole('button', { name: 'R', exact: true }).click()
  await editCode(page, 'mean(1:5)')
  const { data } = await saveNotebook(page)
  expect(data.metadata.kernelspec.name).toBe('ir')
  expect(data.cells).toMatchObject([{ cell_type: 'code', source: 'mean(1:5)', outputs: [] }])
})

test('edits, downloads and reopens code and Markdown in a fresh document', async ({ page }) => {
  await openNotebook(page, 'empty')
  await addCell(page, 'Python')
  await editCode(page, 'x = 1 + 2\nprint(x)')
  await addCell(page, 'Markdown')
  await editMarkdown(page, '## Results')
  const { path, data } = await saveNotebook(page)
  expect(data.cells).toMatchObject([
    { cell_type: 'code', source: 'x = 1 + 2\nprint(x)' },
    { cell_type: 'markdown', source: '## Results' },
  ])

  await openNotebook(page, 'empty')
  await page.getByLabel('Open notebook').setInputFiles(path)
  await expect(page.locator('.cm-line')).toHaveText(['x = 1 + 2', 'print(x)'])
  await expect(page.getByRole('heading', { level: 2, name: 'Results' })).toBeVisible()
  expect((await saveNotebook(page)).data).toEqual(data)
})

test('undo and redo restore deleted source via keyboard shortcuts', async ({ page }) => {
  await openNotebook(page, 'mixed')
  await page.getByText('[1]', { exact: true }).click()
  await page.keyboard.press('Delete')
  await expect(page.locator('.cm-content')).toHaveText(['mean(c(1, 3))'])
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator('.cm-content')).toHaveText(['print(6 * 7)', 'mean(c(1, 3))'])
  await page.keyboard.press('ControlOrMeta+y')
  await expect(page.locator('.cm-content')).toHaveText(['mean(c(1, 3))'])
})

test('inserts between cells, keeps Run All visible and hides insertion when read-only', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 360 })
  await openNotebook(page, 'mixed')
  const gap = page.getByRole('group', { name: 'Insert after cell 1' })
  await gap.getByRole('button', { name: '+ Python' }).click()
  await expect(page.locator('.cm-content')).toHaveText(['print(6 * 7)', '', 'mean(c(1, 3))'])
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
  await expect(page.getByRole('button', { name: 'Run All' })).toBeInViewport()
  await openNotebook(page, 'read-only')
  await expect(gap).toHaveCount(0)
})
