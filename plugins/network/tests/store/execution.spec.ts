// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { networkExecution } from '../../src/store/networkExecution';
import { ApiClient } from '../../src/api/client';
import { readStudy, studyRevision } from '../../../../packages/study-package/src/index.ts';
import { writeZip } from '../../../../packages/study-package/src/zip.ts';
import { setAuthToken } from '../../src/api/authToken';

const study = { studyId: 'cohort', name: 'Cohort', status: 'published' as const, version: '1', description: '' };
const spec = {
  sharedResources: [{ cohortDefinitions: [{ cohortId: 1, cohortDefinition: { name: 'example' } }] }],
  moduleSpecifications: [{ module: 'CohortGeneratorModule', name: 'CohortGeneratorModule' }],
};
const lock = '{"R":{"Version":"4.5.0"}}';
const ref = await studyRevision(study.studyId, spec);
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
async function digest(data: Uint8Array) {
  const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(data));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('');
}
const environment = await digest(new TextEncoder().encode(lock));
const run = { ...ref, id: 'run', datasetId: 'cdm', status: 'completed', createdAt: '', updatedAt: '' };
async function results(environmentSha256 = environment, signature = 'DUCK') {
  const compressed = new Blob(['12345678' + signature]).stream().pipeThrough(new CompressionStream('gzip'));
  const payload = new Uint8Array(await new Response(compressed).arrayBuffer());
  const identity = { ...ref, method: 'prefect', runId: run.id };
  const files = new Map([
    ['execution.json', bytes({ ...identity, datasetId: 'cdm', environmentSha256, modules: [{ name: 'A', status: 'completed' }] })],
    ['validation.json', bytes({ status: 'passed', valid: true })],
    ['results/results.db.gz', payload],
  ]);
  const hashes: Record<string,string> = {};
  for (const [name, data] of files) hashes[name] = await digest(data);
  files.set('manifest.json', bytes({ ...identity, schemaVersion: '1.0', status: 'completed', files: hashes }));
  return writeZip(files);
}
function setup(submissionScope?: string) {
  const reservation = {
    studyId: 'cohort', siteId: 'site', version: 2, status: 'pending',
    urls: [{ filename: 'results.db.gz', url: '/signed-put' }],
  };
  const config = { submissionScope, mode: 'prefect', datasets: [{ id: 'cdm', name: 'Clinic' }], environmentSha256: environment };
  const backend = { uploaded: new Blob(), rejectCompletion: false, putFailure: false, lostResponse: false, completed: false };
  const request = vi.fn<typeof fetch>(async (url, init) => {
    switch (url) {
      case '/plugins/execution-api/execution/capabilities': return Response.json(config);
      case '/plugins/execution-api/execution/runs': return Response.json(init?.method === 'POST' ? run : [run]);
      case '/plugins/execution-api/execution/runs/run/results': return new Response(await results());
      case '/plugins/execution-api/execution/runs/run/cancel': return Response.json({ ...run, status: 'cancelled' });
      case '/plugins/execution-api/execution/runs/run/retry': return Response.json({ ...run, id: 'second', status: 'queued' });
      case '/signed-json': return Response.json(spec);
      case '/signed-lock': return new Response(lock);
      case '/network/studies/cohort/submissions': return Response.json(reservation);
      case '/signed-get': return new Response(backend.uploaded);
      case '/signed-put':
        backend.uploaded = init?.body as Blob;
        return new Response(null, {status:backend.putFailure ? 503 : 200});
      case '/network/submissions/cohort__site__2/complete':
        if (backend.rejectCompletion) throw Error('completion interrupted');
        backend.completed = true;
        if (backend.lostResponse) throw Error('response lost');
        return Response.json({ ...reservation, status: 'complete' });
      case '/network/submissions/cohort__site__2':
        return Response.json({ ...reservation, urls:[{filename:'results.db.gz',url:'/signed-get'}], status: backend.completed ? 'complete' : 'pending' });
      case '/plugins/execution-api/execution/discovery': return Response.json([{ datasetId:'cdm', enabled:false }]);
      case '/plugins/execution-api/execution/discovery/cdm/enable': return Response.json({ datasetId:'cdm', enabled:true });
      case '/plugins/execution-api/execution/discovery/cdm/disable': return Response.json({ datasetId:'cdm', enabled:false });
      default: throw Error(String(url));
    }
  });
  vi.stubGlobal('fetch', request);
  setAuthToken('access-token');
  const getPackage = vi.fn(async () => ({ studyId: 'cohort', strategusUrl: '/signed-json', renvLockUrl: '/signed-lock' }));
  const store = networkExecution(new ApiClient('/network', () => 'token'), getPackage);
  const calls = (path: string) => request.mock.calls.filter(([url]) => url === path);
  return { store, calls, getPackage, backend, reservation, request };
}
afterEach(() => { setAuthToken(null); vi.unstubAllGlobals(); });

it('packages signed downloads without site tokens and blocks a different environment before dispatch', async () => {
  const { store, calls, getPackage, request } = setup();
  const archive = await store.studyPackage(study);
  expect((await readStudy(archive.blob)).spec).toEqual(spec);
  expect(calls('/signed-json')[0][1]).toEqual({credentials:'omit', redirect:'error'});
  await store.loadCapabilities();
  store.capabilities.value.environmentSha256 = 'x';
  await expect(store.startNetworkStudy(study,'cdm')).rejects.toThrow('environment');
  expect(calls('/plugins/execution-api/execution/runs')).toHaveLength(0);
  getPackage.mockResolvedValueOnce({ studyId: 'other', strategusUrl: '', renvLockUrl: '' });
  await expect(store.studyPackage(study)).rejects.toThrow('Wrong study');
  request.mockResolvedValueOnce(new Response(null, {status: 404}));
  await expect(store.studyPackage(study)).rejects.toThrow('download failed');
});

it('uses a stable dispatch key, loads history, cancels and keeps linked retries', async () => {
  const { store, calls } = setup();
  await store.loadCapabilities();
  await store.startNetworkStudy(study,'cdm');
  await store.startNetworkStudy(study,'cdm');
  const bodies = calls('/plugins/execution-api/execution/runs').map(([,init]) => JSON.parse(String(init?.body)));
  expect(bodies[0]).toEqual(bodies[1]);
  expect(bodies[0]).toMatchObject({ ...ref, spec, environment, network: true, datasetId: 'cdm' });
  await store.refreshRuns();
  await store.changeRun(run,'cancel');
  await store.changeRun(run,'retry');
  expect(store.runs.value.map(r => r.status)).toEqual(['queued','cancelled']);
  await store.prepareReturn(study,run);
  expect(store.review.value?.datasetId).toBe('cdm');
  await expect(store.prepareReturn(study,{ ...run, datasetId:'wrong' })).rejects.toThrow('Incompatible');
  expect(store.review.value).toBeUndefined();
});

it('requires review, resumes a failed upload and reconciles a dropped completion response exactly once', async () => {
  const { store, calls, backend } = setup();
  await expect(store.prepareReturn(study,await results('0'.repeat(64)))).rejects.toThrow('Incompatible');
  await expect(store.prepareReturn(study,await results(environment, 'DATA'))).rejects.toThrow('Invalid DuckDB');
  await expect(store.submitReviewed(true)).rejects.toThrow('Review required');
  await store.prepareReturn(study,await results());
  await expect(store.submitReviewed(false)).rejects.toThrow('Review required');
  const path = '/network/studies/cohort/submissions';
  expect(calls(path)).toHaveLength(0);
  backend.putFailure = true;
  await expect(store.submitReviewed(true)).rejects.toThrow('Upload failed');
  backend.putFailure = false;
  backend.lostResponse = true;
  await expect(store.submitReviewed(true)).rejects.toThrow('response lost');
  const versions = await Promise.all([store.submitReviewed(true), store.submitReviewed(true), store.submitReviewed(true)]);
  expect(versions.map(v => v.version)).toEqual([2,2,2]);
  expect((await store.submitReviewed(true)).status).toBe('complete');
  expect(calls(path)).toHaveLength(1);
  expect(calls('/signed-put')).toHaveLength(2);
  expect(calls('/signed-put')[0][1]).toEqual({method:'PUT', body:store.review.value?.payload, credentials:'omit', redirect:'error'});
  expect(calls('/network/submissions/cohort__site__2/complete')).toHaveLength(1);
});

it('sends no bytes to a malformed reservation, then completes only the reviewed payload', async () => {
  const { store, calls, reservation } = setup();
  await store.prepareReturn(study, await results());
  reservation.studyId = 'another';
  await expect(store.submitReviewed(true)).rejects.toThrow('Invalid submission');
  expect(calls('/signed-put')).toHaveLength(0);
  reservation.studyId = study.studyId;
  expect((await store.submitReviewed(true)).status).toBe('complete');
});

it('reads and toggles discovery using the current host token', async () => {
  const { store, calls } = setup();
  await store.loadDiscovery();
  setAuthToken('new');
  await store.toggleDiscovery(store.schedules.value[0]);
  expect(store.schedules.value[0].enabled).toBe(true);
  expect(calls('/plugins/execution-api/execution/discovery/cdm/enable')[0][1]?.headers).toEqual({authorization:'Bearer new'});
  await store.toggleDiscovery(store.schedules.value[0]);
  expect(store.schedules.value[0].enabled).toBe(false);
});

it('keeps manual mode for a malformed response and recognizes an existing legacy deployment', async () => {
  const {store, request} = setup();
  request.mockResolvedValueOnce(Response.json({mode:'prefect'}));
  await expect(store.loadCapabilities()).rejects.toThrow('Unexpected execution capabilities');
  expect(store.capabilities.value.mode).toBe('designer');
  request.mockResolvedValueOnce(new Response(null, {status:404}));
  await store.loadCapabilities();
  expect(store.capabilities.value.mode).toBe('legacy');
});

it('rechecks the reviewed bytes after a reload and resumes only the same site and owner', async () => {
  const saved = new Map<string,string>();
  vi.stubGlobal('sessionStorage', { getItem:saved.get.bind(saved), setItem:saved.set.bind(saved) });
  const first = setup('user-site');
  await first.store.loadCapabilities();
  const archive = await results();
  await first.store.prepareReturn(study,archive);
  first.backend.rejectCompletion = true;
  await expect(first.store.submitReviewed(true)).rejects.toThrow('completion interrupted');
  expect([...saved.values()]).toEqual([JSON.stringify({ siteId:'site', version:2 })]);
  expect([...saved.keys()][0]).toMatch(/^sibyl\.upload\.[0-9a-f]{64}$/);

  const reload = setup('user-site');
  await reload.store.loadCapabilities();
  await reload.store.prepareReturn(study,archive);
  await expect(reload.store.submitReviewed(false)).rejects.toThrow('Review required');
  reload.backend.uploaded = new Blob(['different']);
  await expect(reload.store.submitReviewed(true)).rejects.toThrow('Upload changed');
  const complete = '/network/submissions/cohort__site__2/complete';
  expect(reload.calls(complete)).toHaveLength(0);
  reload.backend.uploaded = first.backend.uploaded;
  expect((await reload.store.submitReviewed(true)).version).toBe(2);
  expect(reload.calls(complete)).toHaveLength(1);
  expect(reload.calls('/signed-put')).toHaveLength(0);
  expect(reload.calls('/network/studies/cohort/submissions')).toHaveLength(0);

  const other = setup('other-owner');
  await other.store.loadCapabilities();
  await other.store.prepareReturn(study,archive);
  await other.store.submitReviewed(true);
  expect(other.calls('/network/submissions/cohort__site__2')).toHaveLength(0);
  expect(other.calls('/network/studies/cohort/submissions')).toHaveLength(1);
});
