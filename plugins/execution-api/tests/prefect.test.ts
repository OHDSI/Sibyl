import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prefect } from '../functions/prefect.ts';

function harness(...responses: unknown[]) {
  const calls = [];
  const client = prefect('http://prefect/api/', async (url, init) => {
    calls.push([url.replace('http://prefect/api',''), init.method, init.body && JSON.parse(init.body)]);
    const result = responses.shift();
    return result === undefined ? new Response(null, {status:204}) : Response.json(result);
  });
  return { client, calls };
}
const deployment = { id:'worker', parameters:{dataset_id:'dataset'}, paused:false, status:'READY' };
test('dispatch sends bounded parameters, checks availability and never forwards logs', async () => {
  const { client, calls } = harness({ ...deployment, status:'NOT_READY' }, deployment, {id:'flow'},
    {id:'other',state_type:'FAILED'}, {id:'flow',state_type:'RUNNING'}, {status:'REJECT'});
  const run = { id:'local', studyId:'s', revision:'r', specificationSha256:'sha',
    specJson:'{}', datasetId:'clinic', environment:'default', logs:['private'] };
  await assert.rejects(client.start(run), /unavailable/);
  assert.equal(await client.start(run), 'flow');
  assert.deepEqual(calls[2], ['/deployments/worker/create_flow_run','POST',{
    idempotency_key:'sibyl-local', parameters:{run_id:'local',study_id:'s',revision:'r',
      specification_sha256:'sha',spec_json:'{}',dataset_id:'clinic',environment:'default'},
  }]);
  await assert.rejects(client.state('flow'), /Mismatched/);
  assert.equal(await client.state('flow'), 'RUNNING');
  await assert.rejects(client.cancel('flow'), /not accepted/);
});

test('discovery refuses parallel consumers and opt-out cancels pending and running polls from this deployment', async () => {
  const scheduled = { ...deployment, schedules:[{active:true}], global_concurrency_limit:{limit:1},
    concurrency_options:{collision_strategy:'CANCEL_NEW'} };
  const {client, calls} = harness(deployment, scheduled, undefined, [], scheduled, undefined,
    [{id:'scheduled'}, {id:'active'}], {status:'ACCEPT'}, {status:'ACCEPT'},
    [{id:'failed',state_type:'FAILED',start_time:'2026-01-01',message:'private'}]);
  await assert.rejects(client.discovery('site','dataset',true), /single-consumer/);
  assert.equal((await client.discovery('site','dataset',true)).enabled, true);
  const status = await client.discovery('site','dataset',false);
  assert.equal(status.enabled, false);
  assert.equal(status.taskStatus,'failed');
  assert.doesNotMatch(JSON.stringify(status),/private/);
  assert.equal(calls[0][0],'/deployments/name/sibyl-discovery/site-dataset');
  assert.deepEqual(calls[5],['/deployments/worker','PATCH',{paused:true}]);
  assert.deepEqual(calls[6][2].deployments,{id:{any_:['worker']}});
  assert.deepEqual(calls.slice(7,9).map(c => c[0]),['/flow_runs/scheduled/set_state','/flow_runs/active/set_state']);
});

test('scheduled flows without infrastructure can transition directly to cancelled', async () => {
  const {client} = harness({status:'REJECT', state:{type:'CANCELLED'}});
  assert.equal(await client.cancel('waiting'), 'CANCELLED');
});
