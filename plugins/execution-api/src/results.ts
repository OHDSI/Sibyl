import { readResults } from '../../../packages/study-package/src/index.ts';
import type { Revision } from './ledger.ts';

export async function validateArchive(blob: Blob, expected: Revision) {
  const { manifest, execution, payloadName } = await readResults(blob, expected);
  const { datasetId, environmentSha256 } = execution;
  return { runId: manifest.runId, method: manifest.method, payloadName, datasetId, environmentSha256 };
}
