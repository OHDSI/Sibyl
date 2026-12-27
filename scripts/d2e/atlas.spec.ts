import { expect, test, type Page } from '@playwright/test'
import { acceptAtlasLicense } from "./fixtures"

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const overview = '/atlas/#/plugins/studies-plugin/'

// ignoreHTTPSErrors alone does not cover Shinylive service worker registration.
const spki = process.env.D2E_LOCAL_CERT_SPKI
if (spki) test.use({ launchOptions: { args: [`--ignore-certificate-errors-spki-list=${spki}`] } })

test.beforeEach(async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/atlas/')
  await page.locator('input[name="identifier"]').fill('admin')
  await page.locator('input[name="password"]').fill('Updatepassword12345')
  await button(page, 'Sign in').click()
  await expect(page.getByText('Data Exploration', { exact: true }).first()).toBeVisible({ timeout: 60_000 })
  await acceptAtlasLicense(page)
  await page.goto(overview)
  await expect(button(page, 'New Study')).toBeVisible()
})

test('Atlas stores and reopens a Python notebook and deletes the saved row', async ({ page }) => {
  const name = 'Candidate notebook ' + Date.now()
  await button(page, 'New Notebook').click()
  await page.getByLabel('Notebook Title').fill(name)
  await button(page, 'Create').click()
  await button(page, 'Python').first().click()
  const code = page.locator('.cm-content').first()
  await code.click()
  await page.keyboard.insertText('print(6 * 7)')
  const run = page.getByTitle('Run cell (Shift+Enter)')
  await expect(run).toBeEnabled({ timeout: 90_000 })
  await run.click()
  await expect(page.locator('pre').filter({ hasText: /^42\s*$/ }).first()).toBeVisible({ timeout: 120_000 })
  await button(page, 'Save').click()
  await expect(page.getByText('Notebook saved.', { exact: false })).toBeVisible()
  await page.goto(overview)
  await page.getByText(name, { exact: true }).click()
  await expect(code).toContainText('print(6 * 7)')
  await page.locator('.notebook-header').getByRole('button', { name: 'Delete', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText(/Notebook .* deleted\./)).toBeVisible()
  await page.goto(overview)
  await expect(button(page, 'New Notebook')).toBeVisible()
  await expect(page.getByText(name, { exact: true })).toHaveCount(0)
})

test('Pythia needs approval before changing a persisted Strategus design', async ({ page }) => {
  await page.evaluate(() => Object.assign(window, { __sibylPythiaEnabled: true }))
  await button(page, 'New Study').click()
  await page.getByText('Start blank instead').click()
  const title = page.locator('#sec-setup input').first()
  await title.fill('Original')
  const name = 'Approved study ' + Date.now()
  // Act as a deterministic Pythia client. Never send a draft to a model.
  const result = await page.evaluate(async studyName => {
    const tools = (window as any).__pythiaClientTools
    const { revision } = JSON.parse((await tools.call('sibyl_get_study')).content[0].text)
    return tools.call('sibyl_propose_changes', { revision, operations: [{ op: 'setMetadata', studyName }] })
  }, name)
  expect(result.isError).toBe(false)
  await expect(title).toHaveValue('Original')
  await button(page, 'Apply changes').click()
  await expect(title).toHaveValue(name)
  await button(page, 'Save').click()
  await expect(page.locator('.sidebar-actions__state')).toContainText('Saved')
  await page.goto(overview)
  await page.reload()
  await page.getByText(name, { exact: true }).click()
  await expect(page.locator('.sidebar-nav__study-name')).toHaveText(name)
})

test('transfer an incidence design through study.zip and reopen the copy', async ({ page }) => {
  await page.route('**/plugins/ohdsi/execution/capabilities', route => route.fulfill({
    json: { mode: 'designer', discovery: false, datasets: [] },
  }))
  const cohorts = [{ id: 12, name: 'New users' }, { id: 47, name: 'Stroke' }]
  await page.route('**/WebAPI/cohortdefinition', route => route.fulfill({ json: cohorts }))
  await page.route('**/WebAPI/cohortdefinition/*', route => {
    const id = Number(route.request().url().split('/').pop())
    return route.fulfill({ json: { expression: { ConceptSets: [{ id }] } } })
  })
  await button(page, 'New Study').click()
  await page.getByText('Outcome Incidence', { exact: true }).click()
  const name = 'Stroke incidence ' + Date.now()
  await page.locator('#sec-setup input').first().fill(name)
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
  await button(page, 'Run').click()
  const download = page.waitForEvent('download')
  await button(page, 'Download study.zip').click()
  const file = await download
  expect(file.suggestedFilename()).toBe('study.zip')
  await page.goto(overview)
  await page.getByLabel('Import a study copy').setInputFiles(await file.path())
  const title = page.locator('.sidebar-nav__study-name')
  await expect(title).toContainText(name)
  // Reopen the persisted copy from a fresh Studies list, as a user would.
  await page.goto(overview)
  await page.reload()
  await page.locator('.study-name').filter({ hasText: name }).click()
  await expect(title).toContainText(name)
  await page.locator('.sidebar-nav__anchor[aria-label="Cohorts"]').click()
  await expect(page.locator('#sec-cohorts')).toContainText('Stroke')
})

test('Network parcel lists a synthetic site study and Results retains a local import', async ({ page }) => {
  await page.route('**/execution/capabilities', route => route.fulfill({ status: 404 }))
  await page.route('**/network-api/studies', route => route.fulfill({
    json: [{ studyId: 'local', name: 'Synthetic cohort', version: '1.0' }],
  }))
  await page.evaluate(() => {
    Object.assign(window, { __studiesPluginConfig: { networkEnabled: true } })
    window.dispatchEvent(new Event('studies-plugin:config'))
  })
  await button(page, 'Network').click()
  await expect(page.getByText('Synthetic cohort', { exact: true })).toBeVisible()
  await button(page, 'Results').click()
  await page.getByLabel('Import result file').setInputFiles('/work/Synthetic.zip')
  await expect(button(page, 'Synthetic')).toBeVisible()
  await page.reload()
  await button(page, 'Results').click()
  await button(page, 'Synthetic').click()
  await expect(page.locator('iframe[title="Shiny application viewer"]')).toBeVisible({ timeout: 30_000 })
  // Check nested Shinylive content, excluding Atlas navigation in the parent.
  test.setTimeout(360_000)
  await expect.poll(async () => {
    const frames = page.frames().filter(frame => frame !== page.mainFrame())
    const bodies = await Promise.all(frames.map(frame =>
      frame.evaluate(() => document.body?.innerText || '').catch(() => '')))
    return bodies.join(' ')
  }, { timeout: 240_000, intervals: [4000] }).toMatch(/cohort count|data source|incidence|inclusion rule|cohort definition/i)
})

test('admin has access to the seeded demo dataset', async ({ page }) => {
  await page.goto('/d2e/portal')
  await acceptAtlasLicense(page)
  await page.getByRole('button', { name: /Demo dataset.*Have access/ }).click()
  await page.getByRole('listitem').filter({ hasText: 'Description' }).click()
  await expect(page.getByRole('main')).toContainText('Demo dataset')
})
