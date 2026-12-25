import { join } from 'node:path'
import { editCode, expect, test } from './fixtures'

// WebR normally reads the worker, WebAssembly and R filesystem from its CDN.
// Use the matching runtime shipped in the lockfile and keep package installs offline.
test.beforeEach(async ({ context }) => {
  await context.route(/^https:/, async route => {
    const url = new URL(route.request().url())
    if (url.hostname !== 'webr.r-wasm.org') return route.abort()
    const asset = url.pathname.replace(/^\/v[\d.]+\//, '')
    await route.fulfill({
      path: join('node_modules/webr/dist', asset),
      headers: { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' },
    })
  })
})

for (const example of [
  {
    language: 'python',
    runtime: 'Pyodide',
    setup: 'import sys\ntotal = 6 * 7\nprint(total)\nprint("review", file=sys.stderr)',
    fail: 'raise ValueError("invalid cohort")',
  },
  {
    language: 'r',
    runtime: 'WebR',
    setup: 'total <- 6 * 7\ncat(total, "\\n")\nmessage("review")',
    fail: 'stop("invalid cohort")',
  },
]) {
  test(`${example.runtime} displays streams and recovers from a failed cell without losing state`, async ({ page }) => {
    test.setTimeout(150_000)
    const documents: string[] = []
    page.on('framenavigated', frame => {
      if (frame === page.mainFrame()) documents.push(frame.url())
    })
    await page.goto('/tests/e2e/kernel.html?language=' + example.language)
    const run = page.getByTitle('Run cell (Shift+Enter)')
    await expect(run).toBeEnabled({ timeout: 90_000 })

    async function execute(source: string, count: number) {
      await editCode(page, source)
      await run.click()
      await expect(page.getByText('[' + count + ']', { exact: true })).toBeVisible({ timeout: 20_000 })
    }

    await execute(example.setup, 1)
    await expect(page.locator('pre').filter({ hasText: /^42\s*$/ })).toBeVisible()
    await expect(page.locator('pre.text-destructive')).toHaveText('review')

    await execute(example.fail, 2)
    await expect(page.locator('.text-destructive').filter({ hasText: 'invalid cohort' }).first()).toBeVisible()
    await expect(page.locator('pre.text-destructive')).toHaveCount(0)

    await execute('total + 1', 3)
    await expect(page.locator('pre')).toHaveText(['43'])
    await expect(page.getByRole('button', { name: 'Run All' })).toBeEnabled()
    expect(documents, 'starting the worker must not reload the notebook').toHaveLength(1)
  })
}
