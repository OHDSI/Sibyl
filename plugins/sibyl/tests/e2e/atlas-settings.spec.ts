import { test, expect } from '@playwright/test'
import { mockTrexAuth, seedSession } from './_auth'

test('environment deletion requires confirmation and can be cancelled with Escape', async ({ page }, info) => {
  await mockTrexAuth(page)
  await seedSession(page)
  const deleted: string[] = []
  await page.route('**/envs', route => route.fulfill({ json: {
    envs: deleted.length ? [] : [{ envName: 'trial', path: '/study/renv.lock' }],
  } }))
  await page.route('**/envs/trial', route => {
    deleted.push(route.request().method())
    return route.fulfill({ json: {} })
  })
  await page.goto('/')
  await page.getByTestId('nav-settings').click()
  const remove = page.getByTestId('env-delete-trial')
  await remove.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('trial')
  await page.screenshot({ path: info.outputPath('environment-dialog.png'), animations: 'disabled' })
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect(deleted).toEqual([])
  await remove.click()
  await page.getByTestId('env-delete-confirm').click()
  await expect(remove).toHaveCount(0)
  expect(deleted).toEqual(['DELETE'])
})
