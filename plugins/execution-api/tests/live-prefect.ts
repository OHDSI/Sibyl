// Explicit integration test. Run only against a disposable synthetic dataset.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { connection, setup, teardown } from './database.ts';
before(setup);
after(teardown);
import { executionApi } from '../src/api.ts';
import { ledger } from '../src/ledger.ts';
import { prefect } from '../src/prefect.ts';
import { validateArchive } from '../src/results.ts';
import { readStudy, studyRevision } from '../../../packages/study-package/src/index.ts';

test('real Prefect executes one synthetic study and returns a bound, verified archive', { timeout: 240000 }, async () => {
  const { PREFECT_API_URL, SIBYL_TEST_STUDY, SIBYL_TEST_DATASET, SIBYL_RESULTS_DIR } = process.env;
  assert.ok(PREFECT_API_URL && SIBYL_TEST_STUDY && SIBYL_TEST_DATASET && SIBYL_RESULTS_DIR);
  const { manifest, spec } = await readStudy(new Blob([await readFile(SIBYL_TEST_STUDY)]));
  const ref = await studyRevision(manifest.studyId, spec);
  const datasetId = SIBYL_TEST_DATASET;
  const environment = manifest.files[manifest.environment];
  const client = prefect(PREFECT_API_URL);
  let interruptPublication = true;
  const api = executionApi({
    site: 'synthetic', mode: 'prefect', environmentSha256: environment, admins: [], discovery: false,
    datasets: [{ id: datasetId, name: 'Synthetic', users: ['tester'] }],
  }, {
    ledger: (site, owner) => ledger(connection, site, owner),
    prefect: client,
    artifacts: {
      validate: validateArchive,
      async read(id) {
        if (interruptPublication) throw Error('Simulate interrupted result mount');
        return new Blob([await readFile(SIBYL_RESULTS_DIR + '/' + id + '.zip')]);
      },
      async save() { assert.fail(); },
      async remove() { assert.fail(); },
    },
  });
  async function request(path: string, body?: object) {
    const response = await api(new Request('http://localhost/plugins/ohdsi/execution/runs' + path, {
      method: body ? 'POST' : 'GET', headers: { 'x-user-id': 'tester' }, body: JSON.stringify(body),
    }));
    assert.ok(response.ok, 'API returned ' + response.status);
    return path.endsWith('/results') ? response.blob() : response.json();
  }
  const network = process.env.SIBYL_TEST_NETWORK === 'true';
  const start = { ...ref, network, spec, datasetId, environment, idempotencyKey: crypto.randomUUID() };
  let run = await request('', start);
  // The deployment can briefly stop accepting runs after its first READY poll.
  // Reconcile the same ledger entry and Prefect idempotency key, never submit a new study.
  const runId = run.id;
  for (let attempt = 0; attempt < 3 && run.failureStage === 'dispatch' && !run.externalId; attempt++) {
    await wait(2000);
    run = await request('/' + runId);
    assert.equal(run.id, runId);
  }
  assert.ok(run.externalId, run.error);
  console.log('Synthetic run', run.id, 'Prefect flow', run.externalId);
  assert.equal(await client.find(run.id), run.externalId);
  const path = '/' + run.id;
  assert.equal((await request('', start)).externalId, run.externalId);
  let observed = run;
  while (['running','queued'].includes(observed.status)) {
    await wait(1500);
    observed = await request(path);
  }
  assert.equal(observed.failureStage, 'publication', observed.error);
  interruptPublication = false;
  const retried = await request(path + '/retry', {});
  assert.equal(retried.status, 'completed', retried.error);
  assert.equal(retried.externalId, run.externalId);
  const result = await validateArchive(await request(path + '/results'), ref);
  assert.deepEqual(result, { runId: run.id, method: 'prefect', payloadName: network ? 'results.db.gz' : 'results.zip', datasetId, environmentSha256: environment });
});

test('scheduled Prefect work can be located by its request key and cancelled before execution', async () => {
  const { PREFECT_API_URL, SIBYL_TEST_STUDY, SIBYL_TEST_DATASET } = process.env;
  assert.ok(PREFECT_API_URL && SIBYL_TEST_STUDY && SIBYL_TEST_DATASET);
  const { manifest, spec } = await readStudy(new Blob([await readFile(SIBYL_TEST_STUDY)]));
  const ref = await studyRevision(manifest.studyId, spec);
  const client = prefect(PREFECT_API_URL, async (url, init) => {
    if (String(url).endsWith('/create_flow_run')) {
      const body = JSON.parse(String(init.body));
      body.state = { type: 'SCHEDULED', name: 'Scheduled', state_details: {
        scheduled_time: new Date(Date.now() + 86400000).toISOString(),
      } };
      init.body = JSON.stringify(body);
    }
    // Replay only the identical scheduled request with its original key.
    // A server error can occur after Prefect has persisted the run.
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(url, init);
      if (response.ok) return response;
      const status = response.status;
      await response.body?.cancel();
      if (!String(url).endsWith('/create_flow_run') || status < 500 || attempt >= 3) {
        throw Error(`Synthetic Prefect ${init?.method} failed with HTTP ${status}`);
      }
      await wait(500 * attempt);
    }
  });
  const runId = crypto.randomUUID();
  const id = await client.start({
    ...ref, id: runId, specJson: JSON.stringify(spec), environment: 'default', datasetId: SIBYL_TEST_DATASET,
  });
  try {
    assert.equal(await client.find(runId), id);
    assert.equal(await client.state(id), 'SCHEDULED');
  } finally {
    await client.cancel(id);
  }
  assert.equal(await client.state(id), 'CANCELLED');
});
