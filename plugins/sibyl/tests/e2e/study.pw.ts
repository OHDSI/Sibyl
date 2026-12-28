import { readFile } from 'node:fs/promises'
import { test, expect, type Page } from '@playwright/test'

const editor = '/tests/browser/editor.html#/plugins/strategus-plugin/?'

test.beforeEach(async ({ page }) => {
  await page.route('**/plugins/ohdsi/execution/capabilities', route => route.fulfill({ status: 404 }))
  await page.route('**/network-api/**/state', route => route.fulfill({ json: { configured: false, status: 'inactive' } }))
  await page.route('**/WebAPI/cohortdefinition', route => route.fulfill({ json: [] }))
})

// Keep the server row independent of the page so navigation exercises deserialization.
async function mockStudies(page: Page, failFirstCreate = false) {
  const rowId = '845c72ff-03d9-401c-8ab9-dd3d78fb0b66'
  const creates: unknown[] = []
  const updates: unknown[] = []
  let saved: { name: string; description: string; spec: unknown } | undefined
  await page.route('**/trex/graphql', async route => {
    const { query, variables } = route.request().postDataJSON()
    if (query.includes('createNotebookAnalysisDefinition')) {
      creates.push(variables)
      if (failFirstCreate && creates.length === 1) {
        return route.fulfill({ json: { errors: [{ message: 'Temporary failure' }] } })
      }
      saved = variables
      return route.fulfill({ json: { data: {
        createNotebookAnalysisDefinition: { notebookAnalysisDefinition: { rowId } },
      } } })
    }
    if (query.includes('updateNotebookAnalysisDefinitionByRowId')) {
      updates.push(variables)
      if (variables.id !== rowId || !saved) return route.fulfill({ status: 404 })
      saved = { ...saved, ...variables.patch }
      return route.fulfill({ json: { data: {
        updateNotebookAnalysisDefinitionByRowId: { notebookAnalysisDefinition: { rowId } },
      } } })
    }
    if (!query.includes('allNotebookAnalysisDefinitions')) return route.fulfill({ status: 400 })
    const nodes = variables.id === rowId && saved ? [{ ...saved, rowId }] : []
    return route.fulfill({ json: { data: { allNotebookAnalysisDefinitions: { nodes } } } })
  })
  return { rowId, creates, updates }
}

test('study controls use the Atlas primary color for checked and selected states', async ({ page }) => {
  await mockStudies(page)
  await page.goto(editor + 'new=1')
  await page.getByText('Start blank instead').click()
  const outcomes = page.locator('#sec-outcomes')
  const primary = await page.locator('.text-primary').first().evaluate(el => getComputedStyle(el).color)
  const checkbox = outcomes.getByRole('checkbox', { name: 'Detect on descendants' })
  await checkbox.check()
  await expect(outcomes.locator('.v-checkbox .v-icon').first()).toHaveCSS('color', primary)
  await outcomes.locator('.v-select').click()
  await expect(page.locator('.v-list-item--active').first()).toHaveCSS('color', primary)
})

test('a failed save retains edits and reopening a saved design performs no write', async ({ page }) => {
  const { rowId, creates, updates } = await mockStudies(page, true)
  await page.goto(editor + 'new=1')
  await page.getByText('Start blank instead').click()
  const name = page.locator('#sec-setup input').first()
  await name.fill('Safety study')
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeDisabled()
  const save = page.getByRole('button', { name: 'Save', exact: true })
  await save.click()
  await expect(page.getByText('Temporary failure')).toBeVisible()
  await expect(name).toHaveValue('Safety study')
  await save.click()
  await expect(page.locator('.sidebar-actions__state')).toContainText('Saved')
  expect(creates[1]).toMatchObject({ name: 'Safety study', spec: expect.any(Object) })
  await page.goto('about:blank')
  await page.goto(editor + 'study=' + rowId)
  await expect(page.locator('.sidebar-nav__study-name')).toHaveText('Safety study')
  const summary = page.getByRole('button', { name: 'Study summary' })
  await expect(summary).toHaveAttribute('aria-current', 'page')
  await page.locator('.overview-tile').filter({ hasText: 'Setup' }).click()
  await expect(page.locator('#sec-setup')).toBeVisible()
  await summary.click()
  await expect(page.locator('.overview-tile').first()).toBeVisible()
  await page.getByRole('button', { name: 'Study Design', exact: true }).click()
  await expect(name).toHaveValue('Safety study')
  expect(creates).toHaveLength(2)
  expect(updates).toEqual([])
})

async function createIncidenceStudy(page: Page) {
  const cohorts = [{ id: 12, name: 'New users' }, { id: 47, name: 'Stroke' }]
  await page.route('**/WebAPI/cohortdefinition', route => route.fulfill({ json: cohorts }))
  await page.route('**/WebAPI/cohortdefinition/*', route => {
    const id = Number(route.request().url().split('/').pop())
    return route.fulfill({ json: { expression: { ConceptSets: [{ id }] } } })
  })
  await page.goto(editor + 'new=1')
  await page.getByText('Outcome Incidence', { exact: true }).click()
  await page.locator('#sec-setup input').first().fill('Stroke incidence')
  await page.getByLabel('Study Start Date').fill('2020-01-01')
  await page.getByLabel('Study End Date').fill('2024-12-31')
  for (const cohort of cohorts) {
    await page.getByRole('button', { name: 'Add Cohort', exact: true }).click()
    await page.getByRole('dialog').getByRole('row', { name: new RegExp(cohort.name) }).click()
  }
  const stroke = page.locator('#sec-cohorts').getByRole('row', { name: /Stroke/ })
  await stroke.getByText('Target', { exact: true }).click()
  await page.getByRole('option', { name: 'Outcome', exact: true }).click()
  await expect(page.locator('#sec-outcomes input[type=number]')).toHaveValue('365')
}

test('incidence export blocks invalid windows and downloads the preview with cohort IDs and preset dates', async ({ page }) => {
  await createIncidenceStudy(page)
  const cleanWindow = page.locator('#sec-outcomes input[type=number]')
  const run = page.getByRole('button', { name: 'Run', exact: true })
  const review = page.getByRole('button', { name: 'Export', exact: true })
  const download = page.getByRole('button', { name: 'Export JSON' })
  await cleanWindow.fill('-1')
  await expect(run).toBeDisabled()
  await review.click()
  await expect(download).toBeDisabled()
  await expect(page.locator('#editor').getByText('1 outcome(s) have cleanWindow < 0')).toBeVisible()
  await page.getByRole('button', { name: 'Study Design', exact: true }).click()
  await cleanWindow.fill('0')
  await expect(run).toBeEnabled()
  await review.click()
  await expect(page.getByText('All checks passed')).toBeVisible()
  const pending = page.waitForEvent('download')
  await download.click()
  const file = await pending
  expect(file.suggestedFilename()).toBe('analysisSpecification.json')
  const spec = JSON.parse(await readFile(await file.path(), 'utf8'))
  expect(spec).toEqual(JSON.parse(await page.locator('.json-preview').innerText()))
  expect(spec.sharedResources[0].cohortDefinitions).toEqual([
    { cohortId: 12, cohortName: 'New users', cohortDefinition: '{"ConceptSets":[{"id":12}]}' },
    { cohortId: 47, cohortName: 'Stroke', cohortDefinition: '{"ConceptSets":[{"id":47}]}' },
  ])
  expect(spec.moduleSpecifications).toContainEqual(expect.objectContaining({
    module: 'CohortIncidenceModule',
    settings: expect.objectContaining({ irDesign: expect.objectContaining({
      targetDefs: [{ id: 12, cohortId: 12, name: 'New users' }],
      outcomeDefs: [{ id: 1, cohortId: 47, name: 'Stroke', cleanWindow: 0 }],
      timeAtRiskDefs: [{ id: 1, label: '1–365 days from start',
        start: { dateField: 'start', offset: 1 }, end: { dateField: 'start', offset: 365 } }],
      analysisList: [{ targets: [12], outcomes: [1], tars: [1] }],
      studyWindow: { startDate: '20200101', endDate: '20241231' },
    }) }),
  }))
})

test('a failed analysis submission keeps the reviewed design and run parameters for retry', async ({ page }) => {
  const submissions: unknown[] = []
  await page.route('**/plugins/hades-api/hades-api/envs', route => route.fulfill({ json: { envs: [{ envName: 'local-r' }] } }))
  await page.route('**/plugins/hades-api/hades-api/jobs', route => {
    submissions.push(route.request().postDataJSON())
    if (submissions.length === 1) return route.fulfill({ status: 503 })
    return route.fulfill({ json: { jobId: 'run-1' } })
  })
  await createIncidenceStudy(page)
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  const spec = JSON.parse(await page.locator('.json-preview').innerText())
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const submit = dialog.getByRole('button', { name: 'Run', exact: true })
  await expect(submit).toBeDisabled()
  await page.screenshot({ path: 'atlas-snapshots/run-analysis.png', animations: 'disabled' })
  await dialog.getByLabel('CDM schema').fill('synthetic_cdm')
  await dialog.getByRole('combobox', { name: /R environment/ }).press('ArrowDown')
  await page.getByRole('option', { name: 'local-r', exact: true }).click()
  await dialog.getByLabel('Run name').fill('Incidence run')
  await submit.click()
  await expect(dialog.getByText('hades-api /jobs failed: 503')).toBeVisible()
  await submit.click()
  await expect(dialog).not.toBeVisible()
  await expect(page.getByText('Run run-1 started. Track in Studies → Executions')).toBeVisible()
  const body = { spec, cdmSchema: 'synthetic_cdm', envName: 'local-r', name: 'Incidence run' }
  expect(submissions).toEqual([body, body])
})

test('editing updates one study and deleting it requires confirmation and sends only a timestamp', async ({ page }) => {
  const { rowId, creates, updates } = await mockStudies(page)
  await page.goto(editor + 'new=1')
  await page.getByText('Start blank instead').click()
  const name = page.locator('#sec-setup input').first()
  const save = page.getByRole('button', { name: 'Save', exact: true })
  const more = page.getByRole('button', { name: 'More study actions' })
  const remove = page.locator('[aria-disabled]').filter({ hasText: /^Delete study$/ })
  await more.click()
  await expect(remove).toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('Escape')
  await name.fill('First draft')
  await save.click()
  await expect(page.locator('.sidebar-actions__state')).toContainText('Saved')
  await name.fill('Revised study')
  await save.click()
  await expect.poll(() => updates.length).toBe(1)
  expect(updates[0]).toEqual({
    id: rowId,
    patch: { name: 'Revised study', description: '', spec: expect.any(Object), updatedAt: expect.any(String) },
  })
  await page.goto('about:blank')
  await page.goto(editor + 'definition=' + rowId)
  await expect(page.locator('.sidebar-nav__study-name')).toHaveText('Revised study')
  await more.click()
  await remove.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).not.toBeVisible()
  expect(updates).toHaveLength(1)
  await more.click()
  await remove.click()
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect.poll(() => updates.length).toBe(2)
  expect(creates).toHaveLength(1)
  expect(updates).toHaveLength(2)
  expect(updates[1]).toEqual({ id: rowId, patch: { deletedAt: expect.any(String) } })
})

test('a null update blocks All Studies and protects unsaved edits on reload', async ({ page }) => {
  await mockStudies(page)
  await page.goto(editor + 'new=1')
  await page.getByText('Start blank instead').click()
  const name = page.locator('#sec-setup input').first()
  await name.fill('Initial study')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.locator('.sidebar-actions__state')).toContainText('Saved')
  await name.fill('Keep this edit')
  await page.route('**/trex/graphql', route => route.fulfill({
    json: { data: { updateNotebookAnalysisDefinitionByRowId: null } },
  }))
  await page.getByRole('button', { name: 'All Studies' }).click()
  await expect(page.getByText('Study write was not confirmed')).toBeVisible()
  await expect(page.locator('.sidebar-actions__state')).toContainText('Unsaved')
  const warning = page.waitForEvent('dialog')
  await page.evaluate(() => { setTimeout(() => location.reload(), 0) })
  const dialog = await warning
  expect(dialog.type()).toBe('beforeunload')
  await dialog.dismiss()
  await expect(name).toHaveValue('Keep this edit')
})

test('designer mode exports the pinned study and provides local execution instructions', async ({ page }) => {
  await page.route('**/plugins/ohdsi/execution/capabilities', route => route.fulfill({
    json: { mode: 'designer', discovery: false, datasets: [] },
  }))
  await createIncidenceStudy(page)
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText(/sibyl-runner run/)).toBeVisible()
  const download = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Download study.zip' }).click()
  const archive = await download
  expect(archive.suggestedFilename()).toBe('study.zip')
  const data = await readFile(await archive.path())
  expect(data.includes(Buffer.from('environment/renv.lock'))).toBe(true)
  expect(data.includes(Buffer.from('specification/strategus.json'))).toBe(true)
  await expect(dialog.getByRole('status')).toContainText('Revision')
})

test('prefect submission saves the reviewed specification once and retries the same run request', async ({ page }) => {
  const { creates, rowId } = await mockStudies(page)
  const starts: unknown[] = []
  await page.route('**/plugins/ohdsi/execution/capabilities', route => route.fulfill({
    json: { mode: 'prefect', discovery: false, datasets: [{ id: 'clinic', name: 'Clinic' }] },
  }))
  await page.route('**/plugins/ohdsi/execution/runs', route => {
    starts.push(route.request().postDataJSON())
    return starts.length === 1 ? route.fulfill({ status: 503 }) : route.fulfill({ json: { id: 'site-1' } })
  })
  await createIncidenceStudy(page)
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: /site dataset/ }).press('ArrowDown')
  await page.getByRole('option', { name: 'Clinic', exact: true }).click()
  const submit = dialog.getByRole('button', { name: 'Run', exact: true })
  await submit.click()
  await expect(dialog.getByText(/503/)).toBeVisible()
  await submit.click()
  await expect(page.getByText(/Run site-1 started/)).toBeVisible()
  expect(creates).toHaveLength(1)
  expect(starts[0]).toMatchObject({
    studyId: rowId, spec: (creates[0] as { spec: unknown }).spec,
    idempotencyKey: expect.any(String), datasetId: 'clinic', revision: expect.stringMatching(/^[a-f0-9]{64}$/),
  })
  expect(starts[1]).toEqual(starts[0])
})

test('the study menu opens the Atlas JSON picker and cancel preserves the draft', async ({ page }) => {
  await mockStudies(page)
  await page.goto(editor + 'new=1')
  await page.getByText('Start blank instead').click()
  const name = page.locator('#sec-setup input').first()
  await name.fill('Draft before import')
  await page.getByRole('button', { name: 'More study actions' }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByText('Import JSON', { exact: true }).click()
  await (await chooser).setFiles({
    name: 'example.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ sharedResources: [], moduleSpecifications: [] })),
  })
  const dialog = page.getByRole('dialog', { name: 'Replace the study design?' })
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).not.toBeVisible()
  await expect(name).toHaveValue('Draft before import')
})
