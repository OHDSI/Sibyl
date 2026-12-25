import { ref, shallowRef } from 'vue';
import {
  executionClient, exportStudy, readResults, type Capabilities, type Run,
} from '../../../../packages/study-package/src/index.ts';
import { authHeaders, getAuthToken } from '../api/authToken';
import { ApiClient } from '../api/client';
import { type Study, type StudyPackage, type Submission, type SubmissionWithUrls, submissionId } from '../api/types';

export interface Discovery {
  datasetId: string;
  enabled: boolean | null;
  taskStatus?: string;
  lastPoll?: string;
  error?: string;
}

interface Reviewed {
  studyId: string;
  runId: string;
  datasetId: string;
  digest: string;
  checkpoint?: string;
  payload: Blob;
}

async function hash(input: string | ArrayBuffer) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
}

// Central issues signed GETs on lookup, never replacement PUT URLs. Only
// checkpoint successful uploads. A lost response to /complete is recoverable.
function remember(item: Reviewed, reservation: Submission) {
  if (!item.checkpoint) return;
  const { siteId, version } = reservation;
  try { sessionStorage.setItem(item.checkpoint, JSON.stringify({ siteId, version })); }
  catch { /* Storage may be disabled. In-memory retries still work. */ }
}
async function restore(item: Reviewed, api: ApiClient) {
  if (!item.checkpoint) return;
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(item.checkpoint) || 'null'); }
  catch { return; }
  if (!saved || typeof saved.siteId !== 'string' || !/^[A-Za-z0-9_.-]+$/.test(saved.siteId) ||
      !Number.isSafeInteger(saved.version) || saved.version < 1) return;
  const id = submissionId({ studyId: item.studyId, siteId: saved.siteId, version: saved.version });
  const record = await api.get<SubmissionWithUrls>('/submissions/' + encodeURIComponent(id));
  if (submissionId(record) !== id || record.urls.length !== 1 || record.urls[0].filename !== 'results.db.gz') {
    throw Error('Unexpected submission');
  }
  // Local storage is untrusted. Before completing a pending version check
  // that Central holds precisely the bytes reviewed in the current session.
  const bytes = await (await download(record.urls[0].url)).arrayBuffer();
  if (bytes.byteLength !== item.payload.size || await hash(bytes) !== item.digest) throw Error('Upload changed');
  return record;
}

interface Transfer {
  reservation: SubmissionWithUrls;
  uploaded: boolean;
}

// Keep signed upload URLs in memory only. A retry of the same verified payload
// resumes its Central version, including when the completion response was lost.
function transfers(api: ApiClient) {
  const pending = new Map<string, Transfer>();
  const completed = new Map<string, Submission>();
  const inFlight = new Map<string, Promise<Submission>>();

  async function upload(item: Reviewed, key: string) {
    const existing = completed.get(key);
    if (existing) return existing;
    const filename = 'results.db.gz';
    let entry = pending.get(key);
    let result: Submission | undefined;
    if (!entry) {
      const restored = await restore(item, api);
      if (restored) {
        entry = { reservation: restored, uploaded: true };
        result = restored;
      }
    }
    if (!entry) {
      const reservation = await api.post<SubmissionWithUrls>('/studies/' + item.studyId + '/submissions', {
        files: [{ filename }],
      });
      if (reservation.studyId !== item.studyId || reservation.status !== 'pending' || !reservation.siteId ||
          !Number.isInteger(reservation.version) || !reservation.urls.some(u => u.filename === filename && u.url)) {
        throw Error('Invalid submission target');
      }
      entry = { reservation, uploaded: false };
      pending.set(key, entry);
    }
    const id = submissionId(entry.reservation);
    const path = '/submissions/' + id;
    if (entry.uploaded) {
      result ??= await api.get<Submission>(path);
      if (submissionId(result) !== id) throw Error('Submission changed');
    } else {
      const url = entry.reservation.urls.find(u => u.filename === filename)!.url;
      const response = await fetch(url, { method: 'PUT', body: item.payload, credentials: 'omit', redirect: 'error' });
      if (!response.ok) throw Error('Upload failed');
      entry.uploaded = true;
      remember(item, entry.reservation);
    }
    if (!result || result.status === 'pending') result = await api.post<Submission>(path + '/complete');
    if (submissionId(result) !== id || result.status !== 'complete') throw Error('Incomplete submission');
    pending.delete(key);
    completed.set(key, result);
    return result;
  }
  return (item: Reviewed) => {
    const key = item.checkpoint ?? item.studyId + ':' + item.digest;
    const request = inFlight.get(key) ?? upload(item, key).finally(() => inFlight.delete(key));
    inFlight.set(key, request);
    return request;
  };
}

async function download(url: string) {
  const response = await fetch(url, { credentials: 'omit', redirect: 'error' });
  if (!response.ok) throw Error('Package download failed');
  return response;
}

// Validate the gzip trailer as well as the DuckDB signature. Stream the
// expanded bytes without retaining a second full database in memory.
async function checkDatabase(payload: Blob) {
  const reader = payload.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const header = new Uint8Array(12);
  let length = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    if (length < header.length) header.set(value.subarray(0, header.length - length), length);
    length += value.byteLength;
    if (length > 1024 ** 3) {
      await reader.cancel();
      throw Error('Database exceeds the local review limit');
    }
  }
  if (new TextDecoder().decode(header.subarray(8)) !== 'DUCK') throw Error('Invalid DuckDB payload');
}

export function networkExecution(api: ApiClient, getPackage: (id: string) => Promise<StudyPackage>) {
  const client = executionClient(authHeaders);
  const admin = new ApiClient('/plugins/execution-api/execution', getAuthToken);
  const capabilities = ref<Capabilities & { submissionScope?: string }>({ mode: 'designer', datasets: [], discovery: false });
  const runs = ref<Run[]>([]);
  const schedules = ref<Discovery[]>([]);
  const review = shallowRef<Reviewed>();
  const send = transfers(api);

  async function loadCapabilities() {
    const next = await client.capabilities();
    if (!['prefect', 'legacy', 'designer'].includes(next.mode) || !Array.isArray(next.datasets)) {
      throw Error('Unexpected execution capabilities');
    }
    capabilities.value = next;
  }
  async function studyPackage(study: Study) {
    const pkg = await getPackage(study.studyId);
    if (pkg.studyId !== study.studyId) throw Error('Wrong study package');
    const [definition, lock] = await Promise.all([download(pkg.strategusUrl), download(pkg.renvLockUrl)]);
    const spec = await definition.json();
    const archive = await exportStudy(study.studyId, study.name, spec, await lock.text(), true);
    return { ...archive, spec, environment: archive.manifest.files[archive.manifest.environment] };
  }
  async function refreshRuns() {
    runs.value = await client.runs();
  }
  function update(run: Run) {
    runs.value = [run, ...runs.value.filter(r => r.id !== run.id)];
  }
  async function startNetworkStudy(study: Study, datasetId: string) {
    const { manifest, spec, environment } = await studyPackage(study);
    if (capabilities.value.mode !== 'prefect' || !capabilities.value.datasets.some(d => d.id === datasetId) ||
        environment !== capabilities.value.environmentSha256) {
      throw Error('Dataset or study environment unavailable');
    }
    const { studyId, revision, specificationSha256 } = manifest;
    const idempotencyKey = 'network-' + await hash(JSON.stringify([studyId, revision, datasetId, environment]));
    update(await client.start({ studyId, revision, specificationSha256, datasetId, spec, environment, idempotencyKey, network: true }));
  }
  async function changeRun(run: Run, action: 'cancel' | 'retry') {
    const changed = await client[action](run.id);
    update(changed);
  }
  async function prepareReturn(study: Study, source: Blob | Run) {
    review.value = undefined;
    const { manifest, environment } = await studyPackage(study);
    const run = 'id' in source ? source : undefined;
    const result = await readResults('id' in source ? await client.results(source.id) : source, manifest);
    const { runId, files } = result.manifest;
    if (result.payloadName !== 'results.db.gz' || result.execution.environmentSha256 !== environment ||
        (run && (runId !== run.id || run.datasetId !== result.execution.datasetId))) throw Error('Incompatible results');
    await checkDatabase(result.payload);
    const digest = files['results/results.db.gz'];
    const scope = capabilities.value.submissionScope;
    const checkpoint = scope && 'sibyl.upload.' + await hash(JSON.stringify([
      scope, study.studyId, manifest.revision, result.execution.datasetId, digest,
    ]));
    review.value = {
      studyId: study.studyId, runId, datasetId: result.execution.datasetId,
      digest, checkpoint, payload: result.payload,
    };
  }
  async function submitReviewed(approved: boolean) {
    if (!approved || !review.value) throw Error('Review required');
    return send(review.value);
  }
  async function loadDiscovery() {
    schedules.value = await admin.get<Discovery[]>('/discovery');
  }
  async function toggleDiscovery(schedule: Discovery) {
    const action = schedule.enabled ? 'disable' : 'enable';
    const result = await admin.post<Discovery>('/discovery/' + encodeURIComponent(schedule.datasetId) + '/' + action);
    schedules.value = schedules.value.map(s => s.datasetId === schedule.datasetId ? result : s);
  }
  return {
    capabilities, loadCapabilities, studyPackage, runs, refreshRuns, startNetworkStudy, changeRun,
    review, prepareReturn, submitReviewed, schedules, loadDiscovery, toggleDiscovery,
  };
}
