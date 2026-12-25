import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('central.web.tokens', JSON.stringify({
      accessToken: 'test-admin', expiresAtMs: Date.now() + 600_000,
    }));
  });
});

test('registers a site and clears its one-time secret when the dialog is dismissed', async ({ page }) => {
  const registrations: unknown[] = [];
  const site = { siteId: 'north', name: 'North', contact: 'north@example.org', status: 'active', cognitoClientId: 'north-id' };
  await page.route('**/sites', route => {
    if (route.request().isNavigationRequest()) return route.continue();
    if (route.request().method() === 'POST') {
      registrations.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, json: { ...site, clientSecret: 'only-once' } });
    }
    return route.fulfill({ json: registrations.length ? [site] : [] });
  });
  await page.goto('/sites');
  const register = page.getByRole('button', { name: 'Register site' });
  await register.click();
  const dialog = page.getByRole('dialog', { name: 'Register site' });
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: 'atlas-snapshots/register-site.png', animations: 'disabled' });
  await dialog.getByLabel('Name').fill(site.name);
  await dialog.getByLabel('Contact email').fill(site.contact);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog.getByLabel('Client secret', { exact: true })).toHaveValue('only-once');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Delete North' })).toBeVisible();
  await register.click();
  await expect(dialog.getByLabel('Name')).toHaveValue('');
  await expect(dialog.getByLabel('Client secret', { exact: true })).toHaveCount(0);
  expect(registrations).toEqual([{ name: site.name, contact: site.contact }]);
});

test('creates a draft, uploads both files and keeps rows beyond the first ten actionable', async ({ page }) => {
  const studies = Array.from({ length: 10 }, (_, i) => ({
    studyId: 'old-' + i, name: 'Archive ' + i, status: 'archived', version: '1.0.0',
  }));
  const study = { studyId: 'incidence', name: 'Incidence', status: 'draft', version: '1.0.0' };
  const writes: unknown[] = [];
  await page.route('**/studies', route => {
    if (route.request().isNavigationRequest()) return route.continue();
    if (route.request().method() === 'POST') {
      writes.push(route.request().postDataJSON());
      studies.push(study);
      return route.fulfill({ status: 201, json: { study, uploads: {
        strategus: { url: '/upload/spec' }, renvLock: { url: '/upload/lock' },
      } } });
    }
    return route.fulfill({ json: studies });
  });
  await page.route('**/upload/*', route => {
    const request = route.request();
    writes.push([request.method(), new URL(request.url()).pathname, request.postDataJSON()]);
    return route.fulfill({ status: 204 });
  });
  await page.route('**/studies/incidence/publish', route => {
    writes.push(route.request().method());
    study.status = 'published';
    return route.fulfill({ json: study });
  });
  await page.goto('/studies');
  await page.getByRole('button', { name: 'New study' }).click();
  const dialog = page.getByRole('dialog', { name: 'New study' });
  await dialog.getByLabel('Name').fill(study.name);
  await dialog.getByLabel('Description').fill('Example');
  const create = dialog.getByRole('button', { name: 'Create draft' });
  const files = dialog.locator('input[type=file]');
  await files.first().setInputFiles('tests/e2e/fixtures/strategus.json');
  await expect(create).toBeDisabled();
  await files.last().setInputFiles('tests/e2e/fixtures/renv.lock');
  await create.click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole('row').filter({ hasText: 'Incidence' });
  await row.getByRole('button', { name: 'Publish' }).click();
  await expect(row.getByRole('button', { name: 'Archive' })).toBeVisible();
  expect(writes).toEqual([
    { name: study.name, description: 'Example', version: '1.0.0' },
    ['PUT', '/upload/spec', { moduleSpecifications: [] }],
    ['PUT', '/upload/lock', { R: { Version: '4.5.0' } }],
    'POST',
  ]);
});

test('searches submissions and downloads the selected site and version', async ({ page, context }) => {
  const submission = { siteId: 'north', studyId: 'incidence', files: [{ filename: 'results.db.gz' }] };
  await page.route('**/studies/incidence/submissions', route => route.fulfill({ json: [
    { ...submission, version: 1, status: 'failed' },
    { ...submission, version: 2, status: 'complete' },
  ] }));
  await page.route('**/submissions/incidence__north__2', route => route.fulfill({
    json: { urls: [{ filename: 'results.db.gz', url: '/signed/results' }] },
  }));
  await context.route('**/signed/results', route => route.fulfill({ body: 'example results' }));
  await page.goto('/submissions');
  const search = page.getByLabel('Study ID', { exact: true });
  await search.fill('incidence');
  await search.press('Enter');
  const row = page.getByRole('row').filter({ hasText: 'complete' });
  await expect(row).toContainText('north');
  const opened = page.waitForEvent('popup');
  await row.getByRole('button', { name: 'Download' }).click();
  await expect(await opened).toHaveURL(/\/signed\/results$/);
});
