import { test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { checkReference } from '../fixtures/check-reference.mjs'
import { serveWebR } from './webR'

for (const language of ['r', 'python'] as const) {
  test(language + ' builder matches the Strategus reference in Chromium', async ({ page }) => {
    page.on('pageerror', error => console.error(error))
    if (language === 'r') await serveWebR(page)
    await page.goto('/tests/worker-parity/')

    const extension = language === 'r' ? 'R' : 'py'
    const source = readFileSync('tests/fixtures/build-reference.' + extension, 'utf8')
    const actual = await page.evaluate(async ({ language, source }) => {
      const { run } = await import('./run.ts')
      return run(language, source)
    }, { language, source })
    checkReference(actual, language)
  })
}
