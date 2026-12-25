import { writeFile } from 'node:fs/promises'
import { test, expect, openNotebook, editCode } from './fixtures'

test('SC-001 creates the first Python editor within ten seconds', async ({ page }) => {
  await openNotebook(page, 'empty')
  const start = performance.now()
  await page.getByRole('button', { name: 'Python', exact: true }).click()
  await expect(page.locator('.cm-content')).toBeEditable({ timeout: 10_000 })
  expect(performance.now() - start).toBeLessThan(10_000)
})

test('SC-004 adds 100 cells and keeps the final editor usable', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  await openNotebook(page, 'seeded')
  // Use the bottom append action, after all the cell language menus.
  const append = page.getByRole('button', { name: 'Python', exact: true }).last()
  const editors = page.locator('.cm-content')
  // Measure actual append and render time in Chromium, excluding repeated
  // Playwright selector scans, trace snapshots and protocol round trips.
  const { meanMs, totalMs } = await append.evaluate(async button => {
    const action = button as HTMLButtonElement
    const start = performance.now()
    let meanMs = 0
    for (let index = 1; index <= 100; index++) {
      action.click()
      await new Promise(requestAnimationFrame)
      if (index === 10) meanMs = (performance.now() - start) / 10
    }
    return { meanMs, totalMs: performance.now() - start }
  })
  const path = testInfo.outputPath('cell-timings.json')
  await writeFile(path, JSON.stringify({ firstTenMeanMs: meanMs, hundredCellsMs: totalMs }))
  await testInfo.attach('cell-timings', { path, contentType: 'application/json' })
  await expect(editors).toHaveCount(101)
  await editCode(page, '# Last cell', 100)
  await expect(editors.last()).toHaveText('# Last cell')
  expect(meanMs).toBeLessThan(500)
  expect(totalMs).toBeLessThan(60_000)
})
