import { test, expect } from '@playwright/test'

test('a failed save retains edits and reopening a saved design performs no write', async ({ page }) => {
  let writes = 0
  let saved: { name: string; spec: unknown } | undefined
  await page.route('**/trex/graphql', async route => {
    const { query, variables } = route.request().postDataJSON()
    if (query.includes('createNotebookAnalysisDefinition')) {
      if (++writes === 1) return route.fulfill({ json: { errors: [{ message: 'Temporary failure' }] } })
      saved = variables
      return route.fulfill({ json: { data: {
        createNotebookAnalysisDefinition: { notebookAnalysisDefinition: { rowId: '123' } },
      } } })
    }
    if (query.includes('mutation')) writes++
    const nodes = variables.id === '123' ? [{ ...saved, rowId: '123' }] : []
    await route.fulfill({ json: { data: { allNotebookAnalysisDefinitions: { nodes } } } })
  })
  const editor = '/tests/browser/editor.html#/plugins/strategus-plugin/?'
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
  expect(saved).toMatchObject({ name: 'Safety study', spec: expect.any(Object) })
  await page.goto('about:blank')
  await page.goto(editor + 'study=123')
  await expect(page.locator('.sidebar-nav__study-name')).toHaveText('Safety study')
  await page.getByRole('button', { name: 'Study Design', exact: true }).click()
  await expect(name).toHaveValue('Safety study')
  expect(writes).toBe(2)
})
