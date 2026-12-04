import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { E2E_PORT } from './host/port'

// Story 3 (charts) of specs/001-notebook-results-exploration: with a Strategus result in the
// browser's library, a real notebook (real editor, real WebR kernel, real rD2E bootstrap)
//   - loads it, prints a table and draws base R and ggplot2 charts shown as image/png (FR-016)
//   - shows two plots of one cell in order (story 3, scenario 2)
//   - keeps the charts in the saved notebook (FR-017, T034)
//   - never downloads the result file again (SC-008)
//
// What is real: the plugin's own entry (src/main.ts) mounted by tests/e2e/host (a test-only
// page: the sibyl shell needs a trex backend and the private atlas-ui registry), WebR (served
// by the vite dev server, packages from repo.r-wasm.org: ggplot2 is installed on first use, so
// this test needs network), IndexedDB in the browser.
// What is mocked (page.route): the trex GraphQL notebook store (in memory, see below) and
// `GET /strategus/results` (the list that list_results() reads). Nothing else.
//
// Known gap, deliberately not fixed here (validation-report B1): the generic kernel does not
// auto-print the last value of a cell. A data frame, and equally a bare ggplot object, shows no
// output, so every cell below that shows a table or a ggplot2 chart wraps it in print().

const here = path.dirname(fileURLToPath(import.meta.url))
const EXAMPLE_ZIP = path.resolve(
  here,
  '../../../results-viewer/examples/ohdsi-report-example-results.zip'
)

const HOST = `http://127.0.0.1:${E2E_PORT}/tests/e2e/host/`
const NOTEBOOK_ID = '5b7a1f0e-3c2d-4e8a-9d61-0a2b3c4d5e6f'
const RESULT_ID = 'e2e-example-result'
const RESULT_NAME = 'ohdsi-report-example-results.zip'

// Generous: first WebR boot + rD2E bootstrap + (first use) ggplot2 download.
const KERNEL_READY_MS = 180_000
const CELL_MS = 120_000

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Raw base64 of a src that is either a data URL or bare base64 (both render in the output). */
function pngBytes(src: string): Buffer {
  return Buffer.from(src.replace(/^data:image\/png;base64,/, ''), 'base64')
}

/** The image is a real PNG: signature, and 8-bit dimensions from the IHDR chunk. */
function expectPng(src: string): { width: number; height: number } {
  const b = pngBytes(src)
  expect(b.subarray(0, 8).equals(PNG_SIGNATURE), `not a PNG, src starts: ${src.slice(0, 40)}`).toBe(true)
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
}

const CELLS = {
  load: ['library(rD2E)', `load_result("${RESULT_NAME}")`].join('\n'),
  // Reads the mocked GET /strategus/results (proves the mock is wired) and the browser library.
  list: 'print(list_results())',
  table: 'print(get_result_table("cg_cohort_count"))',
  base: [
    'd <- get_result_table("cg_cohort_count")',
    'barplot(d$cohort_entries, names.arg = d$cohort_id,',
    '        main = "Cohort entries", xlab = "cohort id", ylab = "entries")',
  ].join('\n'),
  gg: [
    'library(ggplot2)',
    'd <- get_result_table("cg_cohort_count")',
    'p <- ggplot(d, aes(x = factor(cohort_id), y = cohort_entries)) +',
    '  geom_col() +',
    '  labs(title = "Cohort entries", x = "cohort id", y = "entries")',
    'print(p)',
  ].join('\n'),
  // The same barplot as `base`, then a different chart: lets the test check the ORDER of the
  // two images against the single-chart cell instead of just counting them.
  two: [
    'd <- get_result_table("cg_cohort_count")',
    'barplot(d$cohort_entries, names.arg = d$cohort_id,',
    '        main = "Cohort entries", xlab = "cohort id", ylab = "entries")',
    'plot(d$cohort_entries, d$cohort_subjects, main = "Entries vs subjects")',
  ].join('\n'),
} as const
const ORDER = ['load', 'list', 'table', 'base', 'gg', 'two'] as const
type CellKey = (typeof ORDER)[number]

// --- in-memory stand-in for the trex GraphQL notebook store ----------------------------------

interface StoredNotebook {
  rowId: string
  name: string
  description: string
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  content: { metadata: object; cells: Array<Record<string, any>> }
}

function emptyCodeCell(key: CellKey) {
  return {
    id: `cell-${key}`,
    type: 'code',
    language: 'r',
    source: CELLS[key],
    executionCount: null,
    executionState: 'idle',
    outputs: [],
  }
}

function newStore(): { notebook: StoredNotebook; updates: number } {
  const now = new Date().toISOString()
  return {
    updates: 0,
    notebook: {
      rowId: NOTEBOOK_ID,
      name: 'Results charts',
      description: '',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      content: { metadata: {}, cells: ORDER.map(emptyCodeCell) },
    },
  }
}

interface Mocks {
  store: ReturnType<typeof newStore>
  /** Every request that reached a `/strategus/results...` route (page and WebR worker). */
  resultsRequests: string[]
}

async function installMocks(context: BrowserContext): Promise<Mocks> {
  const store = newStore()
  const resultsRequests: string[] = []
  const zipSize = readFileSync(EXAMPLE_ZIP).byteLength

  await context.route('**/trex/graphql', async (route) => {
    const { query, variables } = route.request().postDataJSON() as {
      query: string
      variables?: { id?: string; patch?: Record<string, any> }
    }
    let data: unknown
    if (query.includes('updateNotebookDocumentByRowId')) {
      const patch = variables?.patch ?? {}
      if (patch.content) store.notebook.content = patch.content
      if (patch.name) store.notebook.name = patch.name
      store.notebook.updatedAt = new Date().toISOString()
      store.updates += 1
      data = { updateNotebookDocumentByRowId: { notebookDocument: { rowId: NOTEBOOK_ID } } }
    } else if (query.includes('condition')) {
      data = { allNotebookDocuments: { nodes: [store.notebook] } }
    } else if (query.includes('allNotebookDocuments')) {
      const { content: _content, ...summary } = store.notebook
      data = { allNotebookDocuments: { nodes: [summary] } }
    } else {
      throw new Error(`unexpected GraphQL operation: ${query.slice(0, 80)}`)
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
  })

  await context.route('**/strategus/results**', async (route) => {
    const url = new URL(route.request().url())
    resultsRequests.push(`${route.request().method()} ${url.pathname}`)
    if (route.request().method() === 'GET' && url.pathname === '/strategus/results') {
      // Shape read by list_results() in src/kernels/rD2EResults.R.
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: RESULT_ID,
            name: RESULT_NAME,
            fileName: RESULT_NAME,
            fileSize: zipSize,
            createdAt: '2026-12-01 10:00:00',
          },
        ]),
      })
      return
    }
    // Anything else (in particular `/strategus/results/<id>/download`) must not happen; if it
    // does, the request is recorded above and the test fails on it.
    await route.fulfill({ status: 500, body: 'unexpected request in e2e' })
  })

  return { store, resultsRequests }
}

// --- page helpers ----------------------------------------------------------------------------

/** Writes the example archive into IndexedDB + localStorage like Studies -> Results does. */
async function seedExampleResult(page: Page): Promise<void> {
  const bytes = readFileSync(EXAMPLE_ZIP)
  await page.evaluate(
    async (rec) => {
      await (window as any).__e2e.seedResults([rec])
    },
    {
      id: RESULT_ID,
      name: RESULT_NAME,
      size: bytes.byteLength,
      addedAt: Date.UTC(2026, 11, 1, 10, 0, 0),
      base64: bytes.toString('base64'),
    }
  )
}

// The cell markup has no test ids. From a cell's CodeMirror editor the nearest `.group` ancestors
// are CodeCell's root, then Cell's root (action bar with the run button, editor, outputs), then
// SortableCell's wrapper: the second one is the box that holds everything of one cell.
const CELL_ROOT_FROM_EDITOR = 'xpath=ancestor::div[contains(@class, "group")][2]'

/** The Cell's own container, found from its editor. */
function cellBox(page: Page, key: CellKey): Locator {
  const index = ORDER.indexOf(key)
  return page
    .locator('.cm-editor')
    .nth(index)
    .locator(CELL_ROOT_FROM_EDITOR)
}

function images(cell: Locator): Locator {
  return cell.locator('img[alt="Output"]')
}

async function waitForRKernel(page: Page): Promise<void> {
  // The toolbar shows one dot + label per kernel; the R one turns green when WebR and the rD2E
  // bootstrap are ready. Python (Pyodide) starts in parallel and is not needed here.
  await expect(
    page.locator('div.gap-1\\.5', { has: page.locator('div.bg-success'), hasText: /^R$/ })
  ).toBeVisible({ timeout: KERNEL_READY_MS })
}

async function runCell(page: Page, key: CellKey): Promise<void> {
  const cell = cellBox(page, key)
  await cell.getByTitle('Run cell (Shift+Enter)').click()
  // The gutter shows [ ] idle, [*] running, [n] finished (success or error).
  await expect(cell).toContainText(/\[\d+\]/, { timeout: CELL_MS })
}

async function imageSources(cell: Locator): Promise<string[]> {
  return images(cell).evaluateAll((els) => els.map((el) => (el as HTMLImageElement).src))
}

async function cellText(cell: Locator): Promise<string> {
  return (await cell.innerText()).replace(/\s+/g, ' ')
}

// ---------------------------------------------------------------------------------------------

test.describe('results exploration: charts (story 3)', () => {
  test.use({ baseURL: HOST, viewport: { width: 1280, height: 1000 } })

  test('charts from a loaded result are images, ordered, kept on save and never re-download the file', async ({
    page,
    context,
  }) => {
    test.setTimeout(900_000)

    const { store, resultsRequests } = await installMocks(context)
    const pageErrors: string[] = []
    page.on('pageerror', (e) => pageErrors.push(String(e)))

    await page.goto(`#/plugins/notebook-plugin/?open=${NOTEBOOK_ID}`)
    await expect.poll(() => page.evaluate(() => (window as any).__e2eMounted === true)).toBe(true)
    await seedExampleResult(page)
    await waitForRKernel(page)
    await expect(page.locator('.cm-editor')).toHaveCount(ORDER.length)

    // -- load the result, print a table -------------------------------------------------------
    await runCell(page, 'load')
    const load = cellBox(page, 'load')
    // load_result() reports what it loaded; a failure would show an error output instead.
    await expect(load).toContainText('167 tables')
    expect(await cellText(load)).not.toMatch(/Error|not available/i)

    await runCell(page, 'list')
    const list = cellBox(page, 'list')
    await expect(list).toContainText(RESULT_NAME)
    expect(await cellText(list)).not.toMatch(/Error|could not reach/i)

    await runCell(page, 'table')
    const table = cellBox(page, 'table')
    await expect(table).toContainText('cohort_entries')
    await expect(table).toContainText('cohort_subjects')
    expect(await cellText(table)).not.toMatch(/Error/)
    await expect(images(table)).toHaveCount(0)

    // -- base R chart -------------------------------------------------------------------------
    await runCell(page, 'base')
    const base = cellBox(page, 'base')
    await expect(images(base)).toHaveCount(1)
    const [baseSrc] = await imageSources(base)
    expectPng(baseSrc)

    // -- ggplot2 chart (installed on first use) ----------------------------------------------
    await runCell(page, 'gg')
    const gg = cellBox(page, 'gg')
    await expect(images(gg)).toHaveCount(1)
    const [ggSrc] = await imageSources(gg)
    const png = expectPng(ggSrc)
    expect(ggSrc).not.toBe(baseSrc)

    // Legibility: the image is a real, non-trivial canvas. The exact size is recorded in
    // specs/001-notebook-results-exploration/research.md (R6).
    console.log(`[e2e] default chart canvas: ${png.width} x ${png.height} px`)
    expect(png.width).toBeGreaterThanOrEqual(400)
    expect(png.height).toBeGreaterThanOrEqual(400)
    // ...and the browser really decoded it (not a broken image).
    expect(await images(gg).first().evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(
      png.width
    )

    // -- two plots in one cell, in order ------------------------------------------------------
    await runCell(page, 'two')
    const two = cellBox(page, 'two')
    await expect(images(two)).toHaveCount(2)
    const [first, second] = await imageSources(two)
    expectPng(first)
    expectPng(second)
    // Same drawing code as the single-chart cell comes first, the scatter plot second.
    expect(first).toBe(baseSrc)
    expect(second).not.toBe(first)

    // None of the cells failed.
    for (const key of ORDER) {
      expect(await cellText(cellBox(page, key)), `cell ${key}`).not.toMatch(/Error:/)
    }

    // -- SC-008: the file is read from the browser, never fetched again -----------------------
    expect(
      resultsRequests.filter((r) => /\/strategus\/results\/[^/]+\/download/.test(r)),
      `requests: ${resultsRequests.join(', ')}`
    ).toEqual([])
    // The only request to the results service is the list (the mock was reached, nothing else).
    expect(resultsRequests.length).toBeGreaterThan(0)
    expect(resultsRequests.filter((r) => r !== 'GET /strategus/results')).toEqual([])

    // -- T034 / FR-017: save, reload, charts are still there without running anything --------
    const countsBefore: Record<string, string> = {}
    for (const key of ORDER) {
      countsBefore[key] = (await cellText(cellBox(page, key))).match(/\[(\d+)\]/)?.[1] ?? ''
    }
    expect(Object.values(countsBefore).every((c) => c !== '')).toBe(true)

    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect.poll(() => store.updates, { timeout: 30_000 }).toBe(1)

    const savedCells = store.notebook.content.cells
    const savedPngs = (key: CellKey) =>
      savedCells
        .find((c) => c.id === `cell-${key}`)!
        .outputs.filter((o: any) => o.data?.['image/png'])
        .map((o: any) => o.data['image/png'] as string)
    expect(savedPngs('base')).toHaveLength(1)
    expect(savedPngs('gg')).toHaveLength(1)
    expect(savedPngs('two')).toHaveLength(2)

    await page.reload()
    await expect.poll(() => page.evaluate(() => (window as any).__e2eMounted === true)).toBe(true)
    // No kernel wait, no run click: the images come from the saved notebook alone.
    await expect(images(cellBox(page, 'base'))).toHaveCount(1, { timeout: 30_000 })
    await expect(images(cellBox(page, 'gg'))).toHaveCount(1)
    await expect(images(cellBox(page, 'two'))).toHaveCount(2)
    expect(await imageSources(cellBox(page, 'base'))).toEqual([baseSrc])
    expect(await imageSources(cellBox(page, 'gg'))).toEqual([ggSrc])
    expect(await imageSources(cellBox(page, 'two'))).toEqual([first, second])
    for (const key of ORDER) {
      const label = (await cellText(cellBox(page, key))).match(/\[(\d+)\]/)?.[1]
      expect(label, `execution count of ${key} after reload`).toBe(countsBefore[key])
    }
    // The table text output is kept too.
    await expect(cellBox(page, 'table')).toContainText('cohort_entries')

    // Still no download after the reload.
    expect(resultsRequests.filter((r) => /\/download/.test(r))).toEqual([])

    // An unhandled rejection from the kernel (see validation-report B1) is reported, not hidden.
    if (pageErrors.length) console.log(`[e2e] page errors:\n${pageErrors.join('\n')}`)
  })

  // Documents the known behaviour of validation-report B1 so it is not forgotten: the generic
  // WebRKernel does not render the last value of a cell. Users and examples wrap data frames and
  // ggplot objects in print(). These tests are skipped (fixme) until that is fixed in
  // plugins/notebook; then remove `.fixme` and they must pass.
  const BARE_LAST_VALUES: Array<{ title: string; source: string; expect: (c: Locator) => Promise<void> }> = [
    {
      title: 'a bare data frame',
      source: 'data.frame(a = 1:2, b = c("x", "y"))',
      expect: (c) => expect(c).toContainText('x'),
    },
    {
      title: 'a bare ggplot object',
      source: 'library(ggplot2)\nggplot(data.frame(a = 1:2, b = 3:4), aes(a, b)) + geom_col()',
      expect: (c) => expect(images(c)).toHaveCount(1),
    },
  ]
  for (const bare of BARE_LAST_VALUES) {
    test.fixme(`${bare.title} as the last value of a cell shows output (B1, known gap)`, async ({
      page,
      context,
    }) => {
      test.setTimeout(600_000)
      const { store } = await installMocks(context)
      store.notebook.content.cells = [{ ...emptyCodeCell('table'), source: bare.source }]
      await page.goto(`#/plugins/notebook-plugin/?open=${NOTEBOOK_ID}`)
      await waitForRKernel(page)
      const cell = page.locator('.cm-editor').first().locator(CELL_ROOT_FROM_EDITOR)
      await cell.getByTitle('Run cell (Shift+Enter)').click()
      await expect(cell).toContainText(/\[\d+\]/, { timeout: CELL_MS })
      await bare.expect(cell)
    })
  }
})
