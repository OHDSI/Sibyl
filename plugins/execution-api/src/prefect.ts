import type { RecordData } from './ledger.ts';

interface Deployment {
  id: string;
  paused: boolean;
  status: string;
  parameters?: { dataset_id?: string };
  schedules?: { active: boolean }[];
  concurrency_limit?: number;
  global_concurrency_limit?: { limit: number; active?: boolean };
  concurrency_options?: { collision_strategy: string };
}
interface Flow {
  id: string;
  state_type: string;
  start_time?: string;
}
export interface DiscoveryStatus {
  datasetId: string;
  enabled: boolean;
  lastPoll?: string;
  taskStatus?: string;
  error?: string;
}
export interface Orchestrator {
  start(record: RecordData): Promise<string>;
  state(id: string): Promise<string>;
  find(runId: string): Promise<string | undefined>;
  cancel(id: string): Promise<'CANCELLED' | 'CANCELLING'>;
  discovery(site: string, dataset: string, enabled?: boolean): Promise<DiscoveryStatus>;
}

export function prefect(base: string, send: typeof fetch = fetch): Orchestrator {
  async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    if (!base) throw new Error('No Prefect endpoint');
    const response = await send(base.replace(/\/+$/, '') + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // Prefect response messages and logs can contain inputs. Never forward them.
    if (!response.ok) throw new Error('Prefect request failed');
    return response.status === 204 ? undefined as T : await response.json();
  }
  async function cancel(id: string): Promise<'CANCELLED' | 'CANCELLING'> {
    const result = await api<{ status: string; state?: { type: string } }>('/flow_runs/' + encodeURIComponent(id) + '/set_state', 'POST',
      { state: { type: 'CANCELLING', name: 'Cancelling' } });
    // Prefect 3 rejects the intermediate CANCELLING transition for a
    // scheduled flow with no infrastructure and returns CANCELLED directly.
    if (result.state?.type === 'CANCELLED') return 'CANCELLED';
    if (result.status !== 'ACCEPT' && result.state?.type !== 'CANCELLING') {
      throw new Error('Cancellation not accepted');
    }
    return 'CANCELLING';
  }
  return {
    async start(run) {
      const deployment = await api<Deployment>('/deployments/name/sibyl-study/execute');
      if (!deployment.id || deployment.paused || deployment.status !== 'READY') {
        throw new Error('Study deployment unavailable');
      }
      const flow = await api<Flow>('/deployments/' + encodeURIComponent(deployment.id) + '/create_flow_run', 'POST', {
        idempotency_key: 'sibyl-' + run.id,
        parameters: {
          run_id: run.id, study_id: run.studyId, revision: run.revision,
          specification_sha256: run.specificationSha256, spec_json: run.specJson,
          dataset_id: run.datasetId, environment: run.environment,
          ...(run.network ? { network: true } : {}),
        },
      });
      if (!flow.id) throw new Error('Missing Prefect run ID');
      return flow.id;
    },
    async find(runId) {
      const matches = await api<Flow[]>('/flow_runs/filter', 'POST', {
        flow_runs: { idempotency_key: { any_: ['sibyl-' + runId] } }, limit: 2,
      });
      if (matches.length > 1) throw new Error('Ambiguous dispatch');
      return matches[0]?.id;
    },
    async state(id) {
      const flow = await api<Flow>('/flow_runs/' + encodeURIComponent(id));
      if (flow.id !== id) throw new Error('Mismatched Prefect response');
      return flow.state_type;
    },
    cancel,
    async discovery(site, datasetId, enabled) {
      const deployment = await api<Deployment>('/deployments/name/sibyl-discovery/' + site + '-' + datasetId);
      const id = deployment.id;
      if (!id || deployment.parameters?.dataset_id !== datasetId || typeof deployment.paused !== 'boolean') throw new Error('Unknown deployment');
      if (enabled !== undefined) {
        const limit = deployment.global_concurrency_limit?.limit ?? deployment.concurrency_limit;
        if (enabled && (deployment.global_concurrency_limit?.active === false || !deployment.schedules?.some(s => s.active) || limit !== 1 ||
            deployment.concurrency_options?.collision_strategy !== 'CANCEL_NEW')) {
          throw new Error('Discovery must be scheduled and single-consumer');
        }
        await api('/deployments/' + encodeURIComponent(id), 'PATCH', { paused: !enabled });
        if (!enabled) {
          // Pausing prevents future dispatches. Also withdraw already scheduled work.
          const pending = await api<Flow[]>('/flow_runs/filter', 'POST', {
            deployments: { id: { any_: [id] } },
            flow_runs: { state: { type: { any_: ['SCHEDULED', 'PENDING', 'RUNNING'] } } },
            limit: 100,
          });
          for (const run of pending) await cancel(run.id);
        }
      }
      const [last] = await api<Flow[]>('/flow_runs/filter', 'POST', {
        deployments: { id: { any_: [id] } }, sort: 'START_TIME_DESC', limit: 1,
        flow_runs: { start_time: { is_null_: false } },
      });
      const state = last?.state_type;
      const failed = state === 'FAILED' || state === 'CRASHED';
      return {
        datasetId, enabled: enabled ?? !deployment.paused,
        lastPoll: last?.start_time,
        taskStatus: state && ['RUNNING', 'COMPLETED', 'FAILED', 'CRASHED', 'CANCELLING', 'CANCELLED'].includes(state)
          ? state.toLowerCase() : undefined,
        error: failed ? 'Last poll failed. Check the local discovery service.' : undefined,
      };
    },
  };
}
