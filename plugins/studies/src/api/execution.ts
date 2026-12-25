import { executionClient } from '../../../../packages/study-package/src/index.ts';
import { hostAuthHeaders } from './authToken';

export const execution = executionClient(hostAuthHeaders);

export interface LegacyJob {
  jobId: string;
  status: string;
  databaseName: string;
  currentModule?: string;
  errorMessage?: string;
  logTail?: string[];
}

async function legacy<T>(path: string): Promise<T> {
  const response = await fetch('/plugins/hades-api/hades-api/jobs' + path, { headers: hostAuthHeaders() });
  if (!response.ok) throw Error('Cannot load legacy jobs (' + response.status + ')');
  return response.json();
}
export const legacyJobs = async () => (await legacy<{jobs: LegacyJob[]}>('')).jobs;
export const legacyJob = (id: string) => legacy<LegacyJob>('/' + encodeURIComponent(id));
