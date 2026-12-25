import { expect, test } from '@playwright/test';
import { studyRevision } from '../../../../packages/study-package/src/index.ts';
import { writeZip } from '../../../../packages/study-package/src/zip.ts';

test('pins the lockfile and retries only the reviewed upload on the reserved version', async ({ page }) => {
  const studyId = 'trial';
  const spec = {
    sharedResources: [{ cohortDefinitions: [{ cohortId: 1, cohortDefinition: { name: 'example' } }] }],
    moduleSpecifications: [{ module: 'CohortGeneratorModule' }],
  };
  const lock = '{"R":{"Version":"4.5.0"}}';
  const ref = await studyRevision(studyId, spec);
  const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  async function digest(data: Uint8Array) {
    const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(data));
    return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('');
  }
  const environmentSha256 = await digest(new TextEncoder().encode(lock));
  const datasetId = 'local';
  const calls: string[] = [];
  const execution = '**/plugins/execution-api/execution';
  const site = '**/plugins/network-api';
  await page.route(execution + '/capabilities', route => route.fulfill({ json: {
    mode:'prefect', discovery:false, datasets:[{id:datasetId,name:'Demo'}], environmentSha256,
  } }));
  await page.route(site + '/studies', route => route.fulfill({json:[{studyId, name:'Trial', version:'1'}]}));
  await page.route(site + '/studies/trial/package', route => route.fulfill({json:{
    studyId, strategusUrl:'/signed-spec', renvLockUrl:'/signed-lock',
  }}));
  await page.route('**/signed-spec', route => route.fulfill({json:spec}));
  await page.route('**/signed-lock', route => route.fulfill({body:lock}));
  await page.route(execution + '/runs', route => {
    if (route.request().method() === 'GET') return route.fulfill({json:[]});
    expect(route.request().postDataJSON()).toMatchObject({ ...ref, spec, datasetId, network:true, environment:environmentSha256 });
    calls.push('dispatch');
    return route.fulfill({json:{ ...ref, id:'job', datasetId, status:'queued' }});
  });
  const submission = { studyId, siteId:'site', version:1, status:'pending' };
  await page.route(site + '/studies/trial/submissions', route => {
    calls.push('reserve');
    return route.fulfill({json:{ ...submission, urls:[{filename:'results.db.gz',url:'/signed-upload'}]}});
  });
  await page.route('**/signed-upload', route => {
    const retry = calls.includes('upload');
    calls.push('upload');
    return route.fulfill({status:retry ? 204 : 503});
  });
  await page.route(site + '/submissions/trial__site__1/complete', route => {
    calls.push('complete');
    return route.fulfill({json:{ ...submission, status:'complete' }});
  });
  await page.goto('/');
  const download = page.waitForEvent('download');
  await page.getByRole('button',{name:'Download study ZIP'}).click();
  expect((await download).suggestedFilename()).toBe('study.zip');
  await page.getByRole('button',{name:'Start run'}).click();
  await expect(page.getByText(/local · queued/)).toBeVisible();

  const identity = { ...ref, method:'manual', runId:'external' };
  const compressed = new Blob(['12345678DUCK']).stream().pipeThrough(new CompressionStream('gzip'));
  const payload = new Uint8Array(await new Response(compressed).arrayBuffer());
  const files = new Map([
    ['execution.json', bytes({ ...identity, datasetId, environmentSha256, modules: [{ name:'CohortGeneratorModule',status:'completed' }] })],
    ['validation.json', bytes({ status:'passed',valid:true })],
    ['results/results.db.gz', payload],
  ]);
  const hashes: Record<string,string> = {};
  for (const [name, data] of files) hashes[name] = await digest(data);
  files.set('manifest.json', bytes({ ...identity, schemaVersion:'1.0',status:'completed',files:hashes }));
  const archive = new Uint8Array(await writeZip(files).arrayBuffer());
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', {name:'Choose results ZIP'}).click();
  await (await chooser).element().evaluate((input: HTMLInputElement, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)],'results.zip',{type:'application/zip'}));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles:true }));
  }, Array.from(archive));
  await expect(page.getByText('results.zip', {exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Validate ZIP'}).click();
  const submit = page.getByRole('button',{name:'Submit reviewed results'});
  await expect(submit).toBeDisabled();
  expect(calls).toEqual(['dispatch']);
  await page.getByRole('checkbox', {name:/I reviewed the database/}).check();
  await submit.click();
  await expect(page.getByText(/Retry to resume/)).toBeVisible();
  await submit.click();
  await expect(page.getByText('Submitted version 1.')).toBeVisible();
  expect(calls).toEqual(['dispatch','reserve','upload','upload','complete']);
});
