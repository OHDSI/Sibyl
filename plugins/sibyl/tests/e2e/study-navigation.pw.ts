import { expect, test } from '@playwright/test'
import { mockTrexAuth, seedSession } from './_auth'

test.use({ baseURL: 'http://localhost:5177' })

const studies = [
  { rowId: '3b56b082-2ed0-4a46-8d6b-9a12aefe5b01', name: 'First study', updatedAt: '2026-01-01' },
  { rowId: '3b56b082-2ed0-4a46-8d6b-9a12aefe5b02', name: 'Second study', updatedAt: '2026-01-02' },
]
const list = '/plugins/studies-plugin/'
const editor = '/plugins/strategus-plugin/?study='

test.beforeEach(async ({ page }) => {
  await mockTrexAuth(page)
  await seedSession(page)
  await page.route('**/config/plugins.json', async route => {
    const manifest = await (await route.fetch()).json()
    manifest.plugins = manifest.plugins.filter(({ id }: { id: string }) =>
      ['studies-plugin', 'strategus-plugin'].includes(id))
    await route.fulfill({ json: manifest })
  })
  await page.route('**/network-api/**/state', route => route.fulfill({ json: { configured: false, status: 'inactive' } }))
  await page.route('**/strategus/results', route => route.fulfill({ json: [] }))
  await page.route('**/WebAPI/cohortdefinition', route => route.fulfill({ json: [] }))
  await page.route('**/trex/graphql', route => {
    const { query, variables } = route.request().postDataJSON()
    if (query.includes('allNotebookDocuments')) {
      return route.fulfill({ json: { data: { allNotebookDocuments: { nodes: [] } } } })
    }
    if (!query.includes('allNotebookAnalysisDefinitions')) return route.fulfill({ status: 400 })
    const nodes = studies.filter(s => !variables?.id || s.rowId === variables.id).map(s => ({
      ...s, deletedAt: null, description: '', spec: { sharedResources: [], moduleSpecifications: [] },
    }))
    return route.fulfill({ json: { data: { allNotebookAnalysisDefinitions: { nodes } } } })
  })
})

test('opens each study from the list and returns with browser Back', async ({ page }) => {
  await page.goto(list)
  await expect(page.getByText(studies[0].name, { exact: true })).toBeVisible()
  await page.screenshot({ path: 'atlas-snapshots/studies.png', animations: 'disabled' })
  for (const study of studies) {
    await page.getByText(study.name, { exact: true }).click()
    await expect(page.locator('.sidebar-nav__study-name')).toHaveText(study.name)
    await expect(page).toHaveURL(editor + study.rowId)
    await page.goBack()
    await expect(page).toHaveURL(list)
    await expect(page.getByText(study.name, { exact: true })).toBeVisible()
  }
})

test('direct study links survive a reload and All Studies returns to the list', async ({ page }) => {
  const study = studies[1]
  await page.goto(editor + study.rowId)
  const title = page.locator('.sidebar-nav__study-name')
  await expect(title).toHaveText(study.name)
  await page.reload()
  await expect(title).toHaveText(study.name)
  await page.getByRole('button', { name: 'All Studies' }).click()
  await expect(page).toHaveURL(list)
  await expect(page.getByText(studies[0].name, { exact: true })).toBeVisible()
})

test('a direct execution link reopens the selected run and its logs after reload', async ({ page }) => {
  const run = { id: 'run-123', status: 'completed', studyId: studies[0].rowId, datasetId: 'clinic' }
  await page.route('**/plugins/execution-api/execution/capabilities', route => route.fulfill({
    json: { mode: 'prefect', discovery: false, datasets: [] },
  }))
  await page.route('**/plugins/execution-api/execution/runs', route => route.fulfill({ json: [run] }))
  await page.route('**/plugins/execution-api/execution/runs/run-123', route => route.fulfill({ json: run }))
  await page.route('**/plugins/execution-api/execution/runs/run-123/logs', route => route.fulfill({ json: { logs: ['Finished all modules'] } }))
  await page.goto(list + '?runId=run-123')
  const details = page.getByRole('region', { name: 'Run details' })
  await expect(details).toContainText('clinic · completed')
  await page.reload()
  await details.getByRole('button', { name: 'View logs' }).click()
  await expect(details).toContainText('Finished all modules')
})
