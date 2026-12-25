import assert from 'node:assert/strict';
import { test, beforeAll, afterAll } from 'vitest';
import { configuration, digest, executionApi } from '../src/api.ts';
import { ledger } from '../src/ledger.ts';
import { validateArchive } from '../src/results.ts';
import { writeZip } from '../../../packages/study-package/src/zip.ts';
import { studyRevision } from '../../../packages/study-package/src/index.ts';

import { connection, setup as migrate, teardown } from './database.ts';
beforeAll(migrate, 30000);
afterAll(teardown);
const spec = { name: "O'Brien" };
const ref = await studyRevision('trial', spec);
const environment = await digest('installed');
const request = { ...ref, spec, environment, datasetId: 'clinic', idempotencyKey: 'start' };

async function archive(runId: string, method = 'prefect', extra = {}) {
  const bytes = (obj: unknown) => new TextEncoder().encode(JSON.stringify(obj));
  const files = new Map([
    ['execution.json', bytes({ ...ref, method, runId, environmentSha256: environment, datasetId: 'clinic', modules: [{name:'Test',status:'completed'}], ...extra })],
    ['validation.json', bytes({ status: 'passed', valid: true })],
    ['results/results.db.gz', new Uint8Array([31,139,1])],
  ]);
  const hashes = {};
  for (const [name, value] of files) hashes[name] = await digest(new Blob([value]));
  files.set('manifest.json', bytes({ ...ref, runId, method, schemaVersion: '1.0', status: 'completed', files: hashes }));
  return writeZip(files);
}
function setup() {
  const env = {
    SIBYL_SITE_ID: crypto.randomUUID(), SIBYL_EXECUTION_MODE: 'prefect', SIBYL_ENVIRONMENT_SHA256: environment,
    SIBYL_DATASETS: JSON.stringify([{ id: 'clinic', name: 'Clinic', users: ["O'Neil", 'bob'], studyIds: ['trial'] }]),
    SIBYL_DISCOVERY_ENABLED: 'true', SIBYL_DISCOVERY_ADMINS: "O'Neil",
  };
  const config = configuration(k => env[k] ?? '');
  const files = new Map<string, Blob>();
  const dispatched = new Set<string>();
  const cancelled: string[] = [];
  const service = {
    state: 'SCHEDULED', offline: false,
    ledger: (site, owner) => ledger(connection, site, owner),
    artifacts: {
      read: async id => files.get(id), save: async (id, bytes) => files.set(id, bytes),
      remove: async id => files.delete(id), validate: validateArchive,
    },
    prefect: {
      async start(run) {
        assert.deepEqual(JSON.parse(run.specJson), spec);
        dispatched.add(run.id);
        if (service.offline) throw Error('secret');
        return 'prefect-' + run.id;
      },
      async find(id) { return dispatched.has(id) ? 'prefect-' + id : undefined; },
      async state() { if (service.offline) throw Error('secret'); return service.state; },
      async cancel(id) { cancelled.push(id); return 'CANCELLING'; },
      async discovery(site, datasetId, enabled = false) {
        assert.equal(site, env.SIBYL_SITE_ID);
        if (service.offline) throw Error('secret');
        return { datasetId, enabled };
      },
    },
  };
  const api = executionApi(config, service);
  async function call(path: string, body?: unknown, user = "O'Neil", status = 200) {
    const res = await api(new Request('https://site/execution' + path, {
      headers: { 'x-user-id': user }, method: body === undefined ? 'GET' : 'POST',
      body: body instanceof Blob ? body : JSON.stringify(body),
    }));
    assert.equal(res.status, status, path + ' ' + res.status);
    return res.headers.get('content-type') === 'application/zip' ? res.blob() : res.json();
  }
  const start = () => call('/runs', request, undefined, 202);
  return { start, call, service, dispatched, files, config, cancelled };
}

test('fails closed for unsigned, unauthorized, changed or secret-bearing requests and designer mode', async () => {
  const { call, dispatched, config } = setup();
  await call('/runs', undefined, '', 401);
  await call('/runs', request, 'other', 403);
  await call('/runs', { ...request, studyId: 'other' }, undefined, 403);
  await call('/runs', { ...request, spec: { password: 'abc' } }, undefined, 400);
  await call('/runs', { ...request, spec: {} }, undefined, 409);
  await call('/runs', { ...request, environment: 'different' }, undefined, 409);
  config.mode = 'designer';
  await call('/runs', request, undefined, 403);
  assert.equal(dispatched.size, 0);
  assert.equal(configuration(() => '').mode, 'designer');
  assert.throws(() => configuration(key => key === 'SIBYL_DATASETS' ? '[{}]' : ''));
});

test('lost dispatch responses reuse the durable key and concurrent callers see one run', async () => {
  const { call, service, start, dispatched, config } = setup();
  service.offline = true;
  const [one, two] = await Promise.all([start(), start()]);
  assert.equal(one.id, two.id);
  assert.equal(one.failureStage, 'dispatch');
  assert.doesNotMatch(JSON.stringify(one), /secret|specJson/);
  service.offline = false;
  const path = '/runs/' + one.id;
  assert.equal((await call(path)).externalId, 'prefect-' + one.id);
  assert.equal(dispatched.size, 1);
  await call('/runs', { ...request, revision: '2' }, undefined, 409);
  assert.deepEqual(await call('/runs', undefined, 'bob'), []);
  for (const suffix of ['', '/logs', '/results']) await call(path + suffix, undefined, 'bob', 404);
  await call(path + '/cancel', {}, 'bob', 404);
  await call(path + '/callback', {}, undefined, 404);
  config.site = 'elsewhere';
  assert.deepEqual(await call('/runs'), []);
  config.site = 'original';
  assert.equal((await call('/runs')).length, 0);
});

test('interrupted analysis retries link attempts, cancellation persists and stale versions lose', async () => {
  const { call, start, service, config, cancelled } = setup();
  const first = await start();
  const path = '/runs/' + first.id;
  const scoped = service.ledger(config.site, "O'Neil");
  const stale = await scoped.get(first.id);
  service.state = 'RUNNING';
  assert.equal((await call(path)).status, 'running');
  service.state = 'CRASHED';
  assert.equal((await call(path)).failureStage, 'analysis');
  assert.equal((await scoped.advance(stale, { ...stale, status: 'completed' })).status, 'failed');
  const retry = await call(path + '/retry', {}, undefined, 202);
  assert.equal(retry.parentId, first.id);
  const next = '/runs/' + retry.id;
  service.state = 'RUNNING';
  assert.equal((await call(next + '/cancel', {})).status, 'cancelling');
  assert.deepEqual(cancelled, [retry.externalId]);
  service.state = 'CANCELLED';
  assert.equal((await call(next)).status, 'cancelled');
  await call(next + '/cancel', {}, undefined, 409);
  assert.match((await call(next + '/logs')).logs.at(-1), /cancelled/);
  config.datasets = [];
  assert.deepEqual(await call('/runs'), []);
});

test('publication verifies provenance and can be retried without dispatching another analysis', async () => {
  const { call, start, dispatched, service, files } = setup();
  const { id } = await start();
  const path = '/runs/' + id;
  await call(path + '/results', undefined, undefined, 409);
  service.state = 'COMPLETED';
  files.set(id, await archive('wrong-id'));
  assert.equal((await call(path)).failureStage, 'publication');
  files.set(id, await archive(id));
  const completed = await call(path + '/retry', {});
  assert.equal(completed.status, 'completed');
  assert.equal(dispatched.size, 1);
  assert.equal(await digest(await call(path + '/results')), completed.artifactSha256);
  files.set(id, new Blob(['mutated']));
  await call(path + '/results', undefined, undefined, 409);
});

test('designer imports bind to the requested revision, reject mismatched provenance and deduplicate', async () => {
  const { call, config, files } = setup();
  config.mode = 'designer';
  config.datasets = [];
  const path = '/results/import?' + new URLSearchParams(ref);
  const blob = await archive('result1', 'manual');
  await call(path + '&datasetId=other', blob, undefined, 403);
  await call(path.replace('trial','other'), blob, undefined, 400);
  await call(path, await archive('result1','manual',{ method: 'prefect' }), undefined, 400);
  const run = await call(path, blob, undefined, 201);
  assert.equal(run.status, 'imported');
  assert.equal((await call(path, blob, undefined, 201)).id, run.id);
  assert.equal(files.size, 1);
});

test('only authorized administrators can operate a local discovery schedule', async () => {
  const { call, service } = setup();
  await call('/discovery', undefined, 'bob', 403);
  await call('/discovery/other/enable', {}, undefined, 404);
  assert.equal((await call('/discovery/clinic/enable', {})).enabled, true);
  assert.equal((await call('/discovery/clinic/disable', {})).enabled, false);
  service.offline = true;
  assert.deepEqual(await call('/discovery'), [{datasetId:'clinic', enabled:null, error:'Discovery service unavailable'}]);
});

test('notebooks derive immutable references and cannot bypass dataset or study permissions', async () => {
  const { config, call } = setup();
  const body = { spec, datasetId: 'clinic', idempotencyKey: 'cell-1' };
  await call('/notebook', body, undefined, 403);
  config.datasets[0].studyIds = undefined;
  const run = await call('/notebook', { ...body, studyId: 'ignore-me' }, undefined, 202);
  assert.equal(run.studyId, 'notebook-cell-1');
  assert.equal(run.revision, ref.specificationSha256);
  assert.equal(run.environment, 'default');
  assert.equal((await call('/notebook', body, undefined, 202)).id, run.id);
  await call('/notebook', { ...body, spec: { different: true } }, undefined, 409);
});

test('network runs require an explicit lock and preserve database output on retry', async () => {
  const { call, service, files } = setup();
  const body = { ...request, network:true };
  await call('/runs', { ...body, environment:'default' }, undefined, 409);
  const first = await call('/runs', body, undefined, 202);
  await call('/runs', request, undefined, 409);
  service.offline = true;
  assert.match((await call('/runs'))[0].error, /Prefect unavailable/);
  service.offline = false;
  service.state = 'FAILED';
  await call('/runs/' + first.id);
  const next = await call('/runs/' + first.id + '/retry', {}, undefined, 202);
  assert.equal(next.network, true);
  files.set(next.id, await archive(next.id));
  service.state = 'COMPLETED';
  assert.equal((await call('/runs/' + next.id)).status, 'completed');
});

test('cancelling after a dropped create response targets the original Prefect run', async () => {
  const { call, start, service, cancelled, dispatched } = setup();
  service.offline = true;
  const run = await start();
  assert.equal(run.externalId, undefined);
  service.offline = false;
  const path = '/runs/' + run.id;
  assert.equal((await call(path + '/cancel', {})).status, 'cancelling');
  assert.deepEqual(cancelled, ['prefect-' + run.id]);
  service.state = 'CANCELLED';
  assert.equal((await call(path)).status, 'cancelled');
  assert.equal(dispatched.size, 1);
});

test('the upload checkpoint scope survives refresh but changes with owner or site', async () => {
  const { call, config } = setup();
  const scope = async (user?: string) => (await call('/capabilities', undefined, user)).submissionScope;
  const initial = await scope();
  assert.match(initial, /^[a-f0-9]{64}$/);
  assert.equal(await scope(), initial);
  assert.notEqual(await scope('bob'), initial);
  config.site = 'other-site';
  assert.notEqual(await scope(), initial);
});
