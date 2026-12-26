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
  await page.route('**/plugins/ohdsi/execution/capabilities', route => route.fulfill({
    json: { mode: 'prefect', discovery: false, datasets: [] },
  }))
  await page.route('**/plugins/ohdsi/execution/runs', route => route.fulfill({ json: [run] }))
  await page.route('**/plugins/ohdsi/execution/runs/run-123', route => route.fulfill({ json: run }))
  await page.route('**/plugins/ohdsi/execution/runs/run-123/logs', route => route.fulfill({ json: { logs: ['Finished all modules'] } }))
  await page.goto(list + '?runId=run-123')
  const details = page.getByRole('region', { name: 'Run details' })
  await expect(details).toContainText('clinic · completed')
  await page.reload()
  await details.getByRole('button', { name: 'View logs' }).click()
  await expect(details).toContainText('Finished all modules')
})

test('Pythia proposes an incidence study for human review and manual export', async ({ page }) => {
  const assets = process.env.PYTHIA_ASSETS
  const bundle = assets ? assets + '/sibyl/dist/plugins/pythia-plugin' : process.env.PYTHIA_DIST
  const operations = [
    { op: 'setStudyType', studyType: 'outcomeIncidence' },
    { op: 'setMetadata', studyName: 'Stroke incidence' },
    { op: 'addCohort', cohortId: 12, role: 'Target' },
    { op: 'addCohort', cohortId: 47, role: 'Outcome' },
  ]
  await page.route('**/config/plugins.json', async route => {
    const manifest = await (await route.fetch()).json()
    manifest.plugins = manifest.plugins.filter(({ id }: { id: string }) =>
      ['studies-plugin', 'strategus-plugin'].includes(id))
    if (assets) {
      await route.fulfill({ path: assets + '/sibyl/dist/config/plugins.json' })
      return
    }
    manifest.plugins.push({
      id: 'pythia-plugin', name: 'Pythia', version: '0.1.0',
      entryPoint: 'pythia-plugin/index.system.js', menuItems: [],
      fabMounts: [{ id: 'pythia.fab', label: 'Study assistant', icon: 'mdi-chat-processing-outline' }],
      metadata: { author: 'OHDSI', description: 'Study assistant' },
    })
    await route.fulfill({ json: manifest })
  })
  await page.route('**/WebAPI/cohortdefinition', route => route.fulfill({ json: [
    { id: 12, name: 'New users' }, { id: 47, name: 'Stroke' },
  ] }))
  await page.route('**/WebAPI/cohortdefinition/*', route => route.fulfill({ json: { expression: { ConceptSets: [] } } }))
  if (bundle) {
    for (const file of ['index.system.js', 'style.css']) {
      await page.route('**/pythia-plugin/' + file, route => route.fulfill({ path: bundle + '/' + file }))
    }
  }
  await page.goto('/plugins/strategus-plugin/?new=1')
  await page.getByText(bundle ? 'Design with Pythia' : 'Start blank instead').click()
  const fab = page.getByTestId('plugin-fab-pythia-plugin')
  await expect(fab).toBeVisible()
  const revision = await page.evaluate(async () => {
    const tools = (window as any).__pythiaClientTools
    return JSON.parse((await tools.call('sibyl_get_study')).content[0].text).revision
  })
  const input = { revision, operations }
  if (bundle) {
    // Optional cross-repository run. Only the agent's stream is scripted.
    let turns = 0
    const chat = assets ? '**/plugins/ohdsi/pythia/chat' : '**/trex/pythia/chat'
    await page.route(chat, async route => {
      const tools = route.request().postDataJSON().metadata.clientTools.tools
      expect(tools.map((t: { name: string }) => t.name)).toContain('sibyl_propose_changes')
      expect(route.request().headers().authorization).toBe('Bearer fake-jwt')
      const tool = ++turns === 1
      const events = [
        { type: 'start', messageId: 'm' + turns }, { type: 'start-step' },
        ...(tool ? [{ type: 'tool-input-available', toolCallId: 'proposal', toolName: 'sibyl_propose_changes', input }]
          : [{ type: 'text-start', id: 'answer' }, { type: 'text-delta', id: 'answer', delta: 'Review your proposal.' },
            { type: 'text-end', id: 'answer' }]),
        { type: 'finish-step' }, { type: 'finish', finishReason: tool ? 'tool-calls' : 'stop' },
      ]
      await route.fulfill({ contentType: 'text/event-stream',
        body: events.map(e => 'data: ' + JSON.stringify(e) + '\n\n').join('') + 'data: [DONE]\n\n' })
    })
    const text = page.locator('#sibyl-pythia-panel input[type=text]').last()
    await text.fill('Build a stroke incidence study')
    await text.press('Enter')
  } else {
    await page.evaluate(args => (window as any).__pythiaClientTools.call('sibyl_propose_changes', args), input)
  }
  await expect(page.getByText('Review study changes', { exact: true })).toBeVisible()
  await expect(page.locator('#sec-setup input').first()).toHaveValue('')
  await page.getByRole('button', { name: 'Apply changes' }).click()
  if (bundle) await page.getByRole('button', { name: 'Close assistant' }).click()
  await expect(page.locator('#sec-setup input').first()).toHaveValue('Stroke incidence')
  await page.locator('#sec-setup input').first().fill('Edited manually')
  await expect(page.getByText('Undo changes')).toHaveCount(0)
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await expect(page.getByText('All checks passed')).toBeVisible()
  const spec = JSON.parse(await page.locator('.json-preview').innerText())
  expect(spec.moduleSpecifications.map((m: { module: string }) => m.module)).toContain('CohortIncidenceModule')
  expect(spec.sharedResources[0].cohortDefinitions.map((c: { cohortId: number }) => c.cohortId)).toEqual([12, 47])
})
