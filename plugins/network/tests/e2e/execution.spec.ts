import { expect, test, type Page } from '@playwright/test';

const studies = [
  { studyId: 'incidence', name: 'Incidence', version: '1.0' },
  { studyId: 'safety', name: 'Safety', version: '1.0' },
];
const spec = { moduleSpecifications: [{ module: 'CohortIncidenceModule', settings: {} }] };
const submission = { studyId: 'incidence', siteId: 'north', version: 3 };
const uploadUrl = 'https://example.invalid/upload/3';

async function site(page: Page) {
  const writes: Array<[string, unknown]> = [];
  await page.route('**/network-api/studies', route => route.fulfill({ json: studies }));
  await page.route('**/network-api/studies/incidence/package', route =>
    route.fulfill({ json: { strategusUrl: '/signed/spec.json' } }));
  await page.route('**/signed/spec.json', route => route.fulfill({ json: spec }));
  await page.route('**/hades-api/jobs', route => {
    writes.push(['execute', route.request().postDataJSON()]);
    return route.fulfill({ json: { jobId: 'job-1' } });
  });
  await page.route('**/network-api/studies/incidence/submissions', route => {
    writes.push(['reserve', route.request().postDataJSON()]);
    return route.fulfill({ json: { ...submission, urls: [{ filename: 'results.db.gz', url: uploadUrl }] } });
  });
  await page.route('**/metadata-api/results/export-gz', route => {
    writes.push(['upload', route.request().postDataJSON()]);
    return route.fulfill({ status: 204 });
  });
  await page.route('**/network-api/submissions/*/complete', route => {
    writes.push(['complete', new URL(route.request().url()).pathname]);
    return route.fulfill({ json: submission });
  });
  await page.goto('/');
  const run = (name: string) => page.getByRole('row').filter({ hasText: name })
    .getByRole('button', { name: 'Run & submit' });
  await page.getByLabel('CDM schema').fill('test_cdm');
  await page.getByLabel('hades env').fill('local');
  return { writes, run };
}

test('submits exactly one version after the completed job is uploaded', async ({ page }) => {
  const { writes, run } = await site(page);
  let polls = 0;
  let finish!: () => void;
  const completion = new Promise<void>(resolve => { finish = resolve; });
  await page.route('**/hades-api/jobs/job-1', async route => {
    const running = ++polls === 1;
    if (!running) await completion;
    await route.fulfill({
      json: { status: running ? 'RUNNING' : 'COMPLETED', currentModule: 'Incidence', modulesCompleted: [] },
    });
  });
  await run('Incidence').click();
  try {
    await expect(page.getByText('Running: Incidence (0 modules done)')).toBeVisible();
    await expect(run('Safety')).toBeDisabled();
    expect(writes).toHaveLength(1);
  } finally {
    finish();
  }
  await expect(page.getByText('Submitted version 3.')).toBeVisible({ timeout: 15000 });
  expect(writes).toEqual([
    ['execute', { name: 'incidence', cdmSchema: 'test_cdm', envName: 'local', spec }],
    ['reserve', { files: [{ filename: 'results.db.gz' }] }],
    ['upload', { jobId: 'job-1', uploadUrl }],
    ['complete', '/network-api/submissions/incidence__north__3/complete'],
  ]);
  expect(polls).toBe(2);
  await expect(run('Safety')).toBeEnabled();
});

test('a timed-out package download can be retried and a cancelled job never submits', async ({ page }) => {
  const { writes, run } = await site(page);
  await page.route('**/signed/spec.json', route => route.fulfill({ status: 504 }), { times: 1 });
  await page.route('**/hades-api/jobs/job-1', route => route.fulfill({
    json: { status: 'CANCELLED', errorMessage: 'Stopped by operator', modulesCompleted: [] },
  }));
  await run('Incidence').click();
  await expect(page.getByText('fetch spec failed (504)')).toBeVisible();
  expect(writes).toEqual([]);
  await run('Incidence').click();
  await expect(page.getByText('Stopped by operator')).toBeVisible();
  await expect(run('Incidence')).toBeEnabled();
  expect(writes).toEqual([['execute', { name: 'incidence', cdmSchema: 'test_cdm', envName: 'local', spec }]]);
});
