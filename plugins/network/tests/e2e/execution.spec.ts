import { expect, test, type Page } from '@playwright/test';
import scenario from '../../../../central/shared/tests/fixtures/submission.v1.json' with { type: 'json' };

const studies = [
  scenario.study,
  { studyId: 'safety', name: 'Safety', version: '1.0' },
];
const { spec, pending } = scenario;
const uploadUrl = pending.urls[0].url;

async function site(page: Page) {
  await page.route("**/execution/capabilities", route => route.fulfill({ status: 404 }));
  const writes: Array<[string, unknown]> = [];
  await page.route('**/network-api/studies', route => route.fulfill({ json: studies }));
  await page.route('**/network-api/studies/incidence/package', route =>
    route.fulfill({ json: scenario.package }));
  await page.route(scenario.package.strategusUrl, route => route.fulfill({ json: spec }));
  await page.route('**/hades-api/jobs', route => {
    writes.push(['execute', route.request().postDataJSON()]);
    return route.fulfill({ json: { jobId: 'job-1' } });
  });
  await page.route('**/network-api/studies/incidence/submissions', route => {
    writes.push(['reserve', route.request().postDataJSON()]);
    return route.fulfill({ status: 201, json: pending });
  });
  await page.route('**/metadata-api/results/export-gz', route => {
    writes.push(['upload', route.request().postDataJSON()]);
    return route.fulfill({ status: 204 });
  });
  await page.route('**/network-api/submissions/*/complete', route => {
    writes.push(['complete', new URL(route.request().url()).pathname]);
    return route.fulfill({ json: scenario.complete });
  });
  await page.goto('/');
  const run = (name: string) => page.getByRole('row').filter({ hasText: name })
    .getByRole('button', { name: 'Run & submit' });
  await page.getByLabel('CDM schema').fill('test_cdm');
  await page.getByLabel('hades env').fill('local');
  return { writes, run };
}

test('retries a package timeout and completes one version after upload', async ({ page }) => {
  const { writes, run } = await site(page);
  await page.route(scenario.package.strategusUrl, route => route.fulfill({ status: 504 }), { times: 1 });
  await run('Incidence').click();
  await expect(page.getByText('fetch spec failed (504)')).toBeVisible();
  expect(writes).toEqual([]);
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
    ['reserve', scenario.reserve],
    ['upload', { jobId: 'job-1', uploadUrl }],
    ['complete', '/plugins/network-api/submissions/incidence__north__3/complete'],
  ]);
  expect(polls).toBe(2);
  await expect(run('Safety')).toBeEnabled();
});

test('a cancelled job never submits', async ({ page }) => {
  const { writes, run } = await site(page);
  await page.route('**/hades-api/jobs/job-1', route => route.fulfill({
    json: { status: 'CANCELLED', errorMessage: 'Stopped by operator', modulesCompleted: [] },
  }));
  await run('Incidence').click();
  await expect(page.getByText('Stopped by operator')).toBeVisible();
  await expect(run('Incidence')).toBeEnabled();
  expect(writes).toEqual([['execute', { name: 'incidence', cdmSchema: 'test_cdm', envName: 'local', spec }]]);
});
