import { test, expect, openNotebook, editCode, editMarkdown, saveNotebook } from './fixtures'

test('SC-003 highlights Python keywords separately from identifiers', async ({ page }) => {
  await openNotebook(page, 'seeded')
  await editCode(page, 'def hello():')
  await expect(page.locator('.cm-line')).toHaveText('def hello():')
  const colors = await page.locator('.cm-line').evaluate(line => {
    const token = (word: string) => [...line.querySelectorAll('span')].find(span => span.textContent === word)!
    return [getComputedStyle(token('def')).color, getComputedStyle(token('hello')).color]
  })
  expect(colors[0]).not.toEqual(colors[1])
})

test('SC-007 renders standard Markdown elements', async ({ page }) => {
  await openNotebook(page, 'empty')
  await page.getByRole('button', { name: 'Markdown' }).click()
  await editMarkdown(page, [
    '# Heading', '## Section', '### Detail', '**Bold** and *italic*',
    '- First\n- Second', '1. One\n2. Two', '`inline`',
    '```python\nprint("code")\n```', '[Link](https://example.org)', '> Quote',
  ].join('\n\n'))
  await expect(page.getByRole('heading')).toHaveText(['Heading', 'Section', 'Detail'])
  await expect(page.locator('strong')).toHaveText('Bold')
  await expect(page.locator('em')).toHaveText('italic')
  await expect(page.locator('ul li')).toHaveText(['First', 'Second'])
  await expect(page.locator('ol li')).toHaveText(['One', 'Two'])
  await expect(page.locator('code')).toHaveText(['inline', 'print("code")'])
  await expect(page.getByRole('link', { name: 'Link' })).toHaveAttribute('href', 'https://example.org')
  await expect(page.locator('blockquote')).toHaveText('Quote')
})

test('SC-008 preserves saved results, metadata and execution count on reload', async ({ page }) => {
  await openNotebook(page, 'seeded')
  const { path, data } = await saveNotebook(page)
  expect(data.metadata.title).toBe('Analysis')
  expect(data.cells).toMatchObject([{
    cell_type: 'code', execution_count: 1, source: 'print(6 * 7)',
    outputs: [{ output_type: 'stream', name: 'stdout', text: '42' }],
  }])
  await openNotebook(page, 'empty')
  await page.getByLabel('Open notebook').setInputFiles(path)
  await expect(page.locator('pre')).toHaveText('42')
  await expect(page.getByText('[1]', { exact: true })).toBeVisible()
  expect((await saveNotebook(page)).data).toEqual(data)
})

test('A and B insert cells above and below the selection', async ({ page }) => {
  await openNotebook(page, 'seeded')
  await page.getByText('[1]', { exact: true }).click()
  await page.keyboard.press('b')
  await expect(page.locator('.cm-content')).toHaveText(['print(6 * 7)', ''])
  await page.getByText('[1]', { exact: true }).click()
  await page.keyboard.press('a')
  await expect(page.locator('.cm-content')).toHaveText(['', 'print(6 * 7)', ''])
})
