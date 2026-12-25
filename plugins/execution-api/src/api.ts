import type { Ledger, RecordData, Revision, Run, Status } from './ledger.ts';
import type { Orchestrator } from './prefect.ts';

export interface Dataset {
  id: string;
  name: string;
  users: string[];
  studyIds?: string[];
}
export interface Config {
  mode: 'designer' | 'prefect' | 'legacy';
  site: string;
  datasets: Dataset[];
  environmentSha256?: string;
  discovery: boolean;
  admins: string[];
}
export interface Services {
  ledger(site: string, owner: string): Ledger;
  prefect: Orchestrator;
  artifacts: {
    read(id: string): Promise<Blob>;
    save(id: string, bytes: Blob): Promise<void>;
    remove(id: string): Promise<void>;
    validate(bytes: Blob, revision: Revision): Promise<{ runId: string; datasetId: string; method: string; environmentSha256: string; payloadName: string }>;
  };
}

class Problem extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
const json = (value: unknown, status = 200) => Response.json(value, {
  status, headers: { 'Cache-Control': 'no-store' },
});
const text = new TextEncoder();
const validId = (s: unknown): s is string => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$/.test(s);
const validDigest = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const maxZip = 256 * 1024 * 1024;
const offline = 'Prefect unavailable. Check the worker or export the study for manual execution.';
const terminal: Status[] = ['completed', 'cancelled', 'failed', 'imported'];

export async function digest(input: string | Blob): Promise<string> {
  const data = typeof input === 'string' ? text.encode(input) : await input.arrayBuffer();
  const result = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(result), b => b.toString(16).padStart(2, '0')).join('');
}

export function configuration(env: (key: string) => string): Config {
  const mode = env('SIBYL_EXECUTION_MODE');
  const datasets = JSON.parse(env('SIBYL_DATASETS') || '[]') as Dataset[];
  const site = env('SIBYL_SITE_ID') || 'local';
  const environmentSha256 = env('SIBYL_ENVIRONMENT_SHA256') || undefined;
  if (!validId(site) || !Array.isArray(datasets) || datasets.some(d =>
    !validId(d.id) || typeof d.name !== 'string' || !Array.isArray(d.users) ||
    (d.studyIds !== undefined && !Array.isArray(d.studyIds))) ||
    new Set(datasets.map(d => d.id)).size !== datasets.length ||
    (environmentSha256 && !validDigest(environmentSha256))) throw new Error('Invalid site settings');
  return {
    mode: mode === 'prefect' || mode === 'legacy' ? mode : 'designer',
    site, datasets, environmentSha256, discovery: mode === 'prefect' && env('SIBYL_DISCOVERY_ENABLED') === 'true',
    admins: env('SIBYL_DISCOVERY_ADMINS').split(',').map(s => s.trim()).filter(Boolean),
  };
}

async function bounded(req: Request, limit: number): Promise<Blob> {
  if (!req.body) throw new Problem(400, 'Expected request body');
  const reader = req.body.getReader();
  let length = 0;
  const parts: Blob[] = [];
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    length += chunk.value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new Problem(413, 'Request too large');
    }
    parts.push(new Blob([chunk.value]));
  }
  return new Blob(parts);
}

function revision(body: Record<string, unknown>): Revision {
  const { studyId, revision, specificationSha256 } = body;
  if (!validId(studyId) || !validId(revision) || !validDigest(specificationSha256)) {
    throw new Problem(400, 'Expected immutable study revision and specification digest');
  }
  return { studyId, revision, specificationSha256 };
}

function assertNoSecrets(spec: unknown) {
  if (!spec || typeof spec !== 'object') return;
  for (const [key, value] of Object.entries(spec)) {
    if (/^(password|secret|token|accessToken|connectionDetails|connectionString|authorization|clientSecret|apiKey)$/i.test(key.replace(/[_-]/g, ''))) {
      throw new Problem(400, 'Study contains connection or credential fields');
    }
    assertNoSecrets(value);
  }
}
function publicRun(record: RecordData): Run {
  const { version: _version, specJson: _spec, logs: _logs, ...run } = record;
  return run;
}
function create(data: Revision & Pick<Run, 'datasetId' | 'environment'> & Partial<RecordData>): RecordData {
  const now = new Date().toISOString();
  return { id: crypto.randomUUID(), version: 0, status: 'queued', createdAt: now, updatedAt: now,
    logs: [now + ' ' + (data.status || 'queued')], ...data };
}

export function executionApi(config: Config, services: Services) {
  async function route(req: Request) {
    const owner = req.headers.get('x-user-id')?.trim();
    if (!owner) throw new Problem(401, 'Sign in to use execution');
    const datasets = config.datasets.filter(d => d.users.includes(owner) || d.users.includes('*'));
    const discovery = config.discovery && config.admins.includes(owner);
    const url = new URL(req.url);
    const path = url.pathname.replace(/^.*\/execution\//, '/');
    const method = req.method;
    const managed = () => {
      if (config.mode !== 'prefect') throw new Problem(403, 'Managed execution is disabled');
    };
    function permitted(studyId: string, datasetId: string) {
      return datasets.some(d => d.id === datasetId && (!d.studyIds || d.studyIds.includes(studyId)));
    }
    function visible(run: RecordData) {
      return (run.status === 'imported' && run.datasetId === 'external') || permitted(run.studyId, run.datasetId);
    }
    if (method === 'GET' && path === '/capabilities') {
      return json({ mode: config.mode, discovery, datasets: datasets.map(({ id, name }) => ({ id, name })),
        submissionScope: await digest(JSON.stringify([config.site, owner])), environmentSha256: config.environmentSha256 });
    }
    if (path === '/discovery' || path.startsWith('/discovery/')) {
      if (!discovery) throw new Problem(403, 'Discovery administration disabled');
      if (path === '/discovery' && method === 'GET') {
        return json(await Promise.all(datasets.map(d => services.prefect.discovery(config.site, d.id)
          .catch(() => ({ datasetId: d.id, enabled: null, error: 'Discovery service unavailable' })))));
      }
      const match = path.match(/^\/discovery\/([^/]+)\/(enable|disable)$/);
      if (!match || method !== 'POST' || !datasets.some(d => d.id === match[1])) throw new Problem(404, 'Unknown dataset');
      return json(await services.prefect.discovery(config.site, match[1], match[2] === 'enable'));
    }

    const ledger = services.ledger(config.site, owner);
    const { prefect, artifacts } = services;
    async function advance(run: RecordData, patch: Partial<Run>) {
      const now = new Date().toISOString();
      const logs = [...run.logs, now + ' ' + (patch.status ?? run.status) + (patch.error ? ' ' + patch.error : '')];
      return ledger.advance(run, { ...run, ...patch, version: run.version + 1, updatedAt: now, logs });
    }

    async function publish(run: RecordData) {
      let artifactSha256: string;
      try {
        const blob = await artifacts.read(run.id);
        const result = await artifacts.validate(blob, run);
        if (result.runId !== run.id || result.datasetId !== run.datasetId || result.method !== 'prefect' ||
            (run.environment !== 'default' && result.environmentSha256 !== run.environment) ||
            (run.network && result.payloadName !== 'results.db.gz')) {
          throw new Error('Different execution');
        }
        artifactSha256 = await digest(blob);
      } catch {
        return advance(run, { status: 'failed', failureStage: 'publication', error: 'Results missing or invalid. Restore the archive and retry publication.' });
      }
      return advance(run, { status: 'completed', verification: 'integrity-checked', artifactSha256, failureStage: undefined, error: undefined });
    }

    // Reconciliation is pull-based. No public callback may change a run.
    // Prefect deduplicates repeated dispatch after a crash or lost response.
    async function reconcile(run: RecordData): Promise<RecordData> {
      if (config.mode !== 'prefect' || terminal.includes(run.status)) return run;
      if (run.status === 'publishing') return publish(run);
      if (!run.externalId && run.status === 'cancelling') {
        // A create response can be lost after Prefect accepted the request.
        // Resolve that exact key instead of dispatching again on cancellation.
        const externalId = await prefect.find(run.id);
        if (!externalId) return advance(run, { status: 'cancelled', error: undefined, failureStage: undefined });
        const saved = await advance(run, { externalId, error: undefined, failureStage: undefined });
        return saved.externalId ? reconcile(saved) : saved;
      }
      if (!run.externalId) {
        let externalId: string;
        try { externalId = await prefect.start(run); } catch {
          if (run.failureStage === 'dispatch') return run;
          return advance(run, { error: offline, failureStage: 'dispatch' });
        }
        const saved = await advance(run, { externalId, error: undefined, failureStage: undefined });
        if (saved.status === 'cancelled') await prefect.cancel(externalId);
        return saved;
      }
      let state: string;
      try { state = await prefect.state(run.externalId); } catch {
        throw new Problem(503, offline);
      }
      if (state === 'COMPLETED') {
        const publishing = await advance(run, { status: 'publishing' });
        return publishing.status === 'publishing' ? publish(publishing) : publishing;
      }
      if (state === 'FAILED' || state === 'CRASHED') {
        return advance(run, { status: 'failed', failureStage: 'analysis', error: 'Study execution failed. Review the worker locally.' });
      }
      if (state === 'CANCELLED') return advance(run, { status: 'cancelled' });
      if (state === 'CANCELLING' && run.status !== 'cancelling') return advance(run, { status: 'cancelling' });
      if (run.status === 'cancelling' && state !== 'CANCELLING') {
        if (await prefect.cancel(run.externalId) === 'CANCELLED') return advance(run, { status: 'cancelled' });
      }
      if (state === 'RUNNING' && run.status === 'queued') return advance(run, { status: 'running' });
      return run;
    }

    async function reserve(key: string, request: RecordData) {
      const run = await ledger.reserve(key, request);
      if (run.studyId !== request.studyId || run.revision !== request.revision ||
          run.datasetId !== request.datasetId || run.specificationSha256 !== request.specificationSha256 ||
          run.environment !== request.environment || !!run.network !== !!request.network) throw new Problem(409, 'Idempotency key reused for a different request');
      return reconcile(run);
    }
    if (method === 'POST' && (path === '/runs' || path === '/notebook')) {
      managed();
      const blob = await bounded(req, 8 * 1024 * 1024);
      let body;
      try { body = JSON.parse(await blob.text()); } catch { throw new Problem(400, 'Expected JSON'); }
      if (!body || typeof body !== 'object' || !validId(body.idempotencyKey) || !validId(body.datasetId) ||
          !body.spec || typeof body.spec !== 'object' || Array.isArray(body.spec)) throw new Problem(400, 'Invalid run request');
      assertNoSecrets(body.spec);
      const specJson = JSON.stringify(body.spec);
      const hash = await digest(specJson);
      const notebook = path === '/notebook';
      const ref = revision(notebook ? {
        studyId: 'notebook-' + body.idempotencyKey, revision: hash, specificationSha256: hash,
      } : body);
      const environment = notebook ? 'default' : body.environment;
      const network = !notebook && body.network === true;
      if (network && !validDigest(environment)) throw new Problem(409, 'Network studies require a pinned environment');
      if (!permitted(ref.studyId, body.datasetId)) throw new Problem(403, 'Study or dataset not authorized');
      if (environment !== 'default' && (!config.environmentSha256 || environment !== config.environmentSha256)) {
        throw new Problem(409, 'Study environment does not match the installed worker');
      }
      if (hash !== ref.specificationSha256) throw new Problem(409, 'Specification digest mismatch');
      const run = await reserve((notebook ? 'notebook:' : 'run:') + body.idempotencyKey, create({
        ...ref, datasetId: body.datasetId, environment, specJson, network,
      }));
      return json(publicRun(run), 202);
    }
    if (method === 'POST' && path === '/results/import') {
      const ref = revision(Object.fromEntries(url.searchParams));
      const blob = await bounded(req, maxZip);
      const result = await artifacts.validate(blob, ref).catch(() => { throw new Problem(400, 'Invalid results or wrong revision'); });
      const datasetId = url.searchParams.get('datasetId') || (config.datasets.length ? result.datasetId : 'external');
      if (config.datasets.length || datasetId !== 'external') {
        if (result.datasetId !== datasetId || !permitted(ref.studyId, datasetId)) throw new Problem(403, 'Dataset not authorized');
      }
      const artifactSha256 = await digest(blob);
      const entry = create({ ...ref, status: 'imported', verification: 'integrity-checked',
        datasetId, environment: 'external', artifactSha256 });
      await artifacts.save(entry.id, blob);
      const saved = await ledger.reserve('import:' + artifactSha256, entry);
      if (saved.id !== entry.id) await artifacts.remove(entry.id);
      if (!visible(saved)) throw new Problem(404, 'Run not found');
      return json(publicRun(saved), 201);
    }
    if (method === 'GET' && path === '/runs') {
      const runs = (await ledger.list()).filter(visible);
      return json(await Promise.all(runs.map(async run => {
        try { return publicRun(await reconcile(run)); }
        catch (error) {
          // Keep completed history readable during a temporary worker outage.
          if (error instanceof Problem && error.status === 503) return { ...publicRun(run), error: offline };
          throw error;
        }
      })));
    }
    const match = path.match(/^\/runs\/([a-f0-9-]{36})(?:\/(logs|results|cancel|retry))?$/);
    if (!match) throw new Problem(404, 'Unknown execution route');
    const run = await ledger.get(match[1]);
    if (!run || !visible(run)) throw new Problem(404, 'Run not found');
    const action = match[2];
    if (method === 'GET' && !action) return json(publicRun(await reconcile(run)));
    if (method === 'GET' && action === 'logs') return json({ logs: run.logs });
    if (method === 'GET' && action === 'results') {
      if (!run.artifactSha256 || !['completed', 'imported'].includes(run.status)) throw new Problem(409, 'Results not ready');
      const blob = await artifacts.read(run.id);
      if (await digest(blob) !== run.artifactSha256) throw new Problem(409, 'Result checksum changed');
      return new Response(blob, { headers: {
        'Content-Type': 'application/zip', 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="results.zip"',
      } });
    }
    if (method !== 'POST') throw new Problem(405, 'Unsupported method');
    managed();
    if (action === 'cancel') {
      if (terminal.includes(run.status) || run.status === 'publishing') throw new Problem(409, 'Run can no longer be cancelled');
      const next = await advance(run, { status: 'cancelling' });
      return json(publicRun(await reconcile(next)));
    }
    if (action === 'retry') {
      if (run.status !== 'failed' && run.status !== 'cancelled') throw new Problem(409, 'Only failed or cancelled runs can be retried');
      if (run.failureStage === 'publication') {
        const publishing = await advance(run, { status: 'publishing', failureStage: undefined, error: undefined });
        return json(publicRun(await reconcile(publishing)));
      }
      return json(publicRun(await reserve('retry:' + run.id, create({
        studyId: run.studyId, revision: run.revision, specificationSha256: run.specificationSha256,
        datasetId: run.datasetId, environment: run.environment, specJson: run.specJson, network: run.network, parentId: run.id,
      }))), 202);
    }
    throw new Problem(404, 'Unknown execution action');
  }
  return async (req: Request) => {
    try { return await route(req); }
    catch (err) {
      const p = err instanceof Problem ? err : new Problem(503, 'Execution service unavailable. Check site configuration.');
      return json({ error: { message: p.message } }, p.status);
    }
  };
}
