import { readFile, writeFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { test as base, expect } from '@playwright/test'

// Record the first browser error even when a later locator timeout masks it.
export const test = base.extend({
  page: async ({ page }, use, testInfo) => {
    let firstError: string | undefined
    page.on('pageerror', error => { firstError ??= error.stack ?? error.message })
    page.on('console', message => {
      if (message.type() === 'error' && !message.location().url.endsWith('/favicon.ico')) {
        firstError ??= message.text()
      }
    })
    await use(page)
    if (firstError && testInfo.status !== testInfo.expectedStatus) {
      const path = testInfo.outputPath('first-browser-error.txt')
      await writeFile(path, firstError)
      await testInfo.attach('first-browser-error', { path, contentType: 'text/plain' })
    }
  },
})

export { expect }

export async function openNotebook(page: Page, fixture: 'empty' | 'seeded' | 'read-only' | 'mixed') {
  await page.goto('/tests/e2e/notebook.html?fixture=' + fixture)
  await expect(page.locator('#root[data-v-app]')).toBeVisible()
}

export async function addCell(page: Page, language: 'Python' | 'R' | 'Markdown') {
  await page.getByRole('button', { name: 'Add Cell', exact: true }).click()
  await page.getByRole('menuitem', { name: language + ' Cell', exact: true }).click()
}

export async function editCode(page: Page, source: string, index = 0) {
  const editor = page.locator('.cm-content').nth(index)
  await editor.click()
  await editor.press('ControlOrMeta+a')
  await page.keyboard.insertText(source)
}

export async function editMarkdown(page: Page, source: string) {
  await page.getByText('Click to add markdown content...', { exact: true }).dblclick()
  const editor = page.locator('.cm-content').last()
  await expect(editor).toBeFocused()
  await page.keyboard.insertText(source)
  await editor.press('Escape')
}

export async function saveNotebook(page: Page) {
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  const download = await pending
  expect(download.suggestedFilename()).toBe('analysis.ipynb')
  const path = await download.path()
  const data = JSON.parse(await readFile(path, 'utf8'))
  expect(data).toMatchObject({ nbformat: 4, nbformat_minor: 5 })
  return { path, data }
}
