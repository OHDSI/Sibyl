import { readZip, writeZip } from './zip.ts'

export interface Revision {
  studyId: string
  revision: string
  specificationSha256: string
}
interface Manifest extends Revision {
  schemaVersion: '1.0'
  files: Record<string, string>
}
export interface ResultManifest extends Manifest {
  method: 'manual' | 'prefect'
  status: 'completed'
  runId: string
}
export interface StudyManifest extends Manifest {
  name: string
  specification: string
  environment: string
  runnerVersion?: string
}

const specification = 'specification/strategus.json'
const environment = 'environment/renv.lock'
const bytes = (s: string) => new TextEncoder().encode(s)
async function digest(data: Uint8Array) {
  const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(data))
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('')
}
export async function studyRevision(studyId: string, spec: unknown): Promise<Revision> {
  const revision = await digest(bytes(JSON.stringify(spec)))
  return { studyId, revision, specificationSha256: revision }
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function requireField(value: unknown, error: string): asserts value {
  if (!value) throw Error(error)
}
function parse(files: Map<string, Uint8Array>, name: string) {
  const data = files.get(name)
  requireField(data, 'Missing ' + name)
  const value: unknown = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(data))
  requireField(object(value), 'Invalid ' + name)
  return value
}
async function open(file: Blob) {
  const files = await readZip(file)
  const m = parse(files, 'manifest.json')
  files.delete('manifest.json')
  requireField(m.schemaVersion === '1.0' && typeof m.studyId === 'string' && m.studyId.trim() &&
    typeof m.revision === 'string' && m.revision.trim() && typeof m.specificationSha256 === 'string' &&
    /^[\da-f]{64}$/.test(m.specificationSha256) && object(m.files) &&
    Object.keys(m.files).length === files.size, 'Invalid package manifest')
  for (const [name, data] of files) {
    requireField(m.files[name] === await digest(data), 'Checksum mismatch for ' + name)
  }
  return { files, m }
}
function checkSpec(spec: unknown) {
  requireField(object(spec) && Array.isArray(spec.sharedResources) && Array.isArray(spec.moduleSpecifications)
    && spec.moduleSpecifications.length, 'Missing analysis specification')
  const moduleNames = spec.moduleSpecifications.map(m => m.module)
  requireField(moduleNames.every(name => typeof name === 'string' && /^[A-Za-z]+Module$/.test(name)) &&
    new Set(moduleNames).size === moduleNames.length, 'Invalid or duplicate Strategus module')
  const dependencies = new Map<string, Uint8Array>()
  const cohorts = spec.sharedResources.flatMap(r => r.cohortDefinitions ?? [])
  const seen = new Set<number>()
  // Evidence synthesis uses previous estimates without materializing cohorts.
  requireField(cohorts.length || moduleNames.every(name => name === 'EvidenceSynthesisModule'),
    'Resolve cohorts before export')
  function safe(key: string, value: unknown) {
    requireField(!/^(?:password|secret|token|accessToken|connectionString|connectionDetails|authorization|apiKey|__proto__|prototype|constructor)$/i.test(key),
      'Remove connection details or credentials before export')
    return value
  }
  for (const c of cohorts) {
    const def = typeof c.cohortDefinition === 'string' ? JSON.parse(c.cohortDefinition || 'null') : c.cohortDefinition
    requireField(Number.isInteger(c.cohortId) && !seen.has(c.cohortId) && object(def) && Object.keys(def).length,
      'Unresolved or duplicate cohort ' + c.cohortId)
    const sets = Array.isArray(def.ConceptSets) ? def.ConceptSets : []
    const ids = new Set(sets.map(set => set.id))
    const expression = JSON.stringify(def, (key, value) => {
      if (/^codesetId$/i.test(key) && value != null) {
        requireField(ids.has(value), 'Unresolved concept set ' + value)
      }
      return safe(key, value)
    })
    dependencies.set('cohorts/' + c.cohortId + '.json', bytes(expression))
    if (sets.length) dependencies.set('concepts/' + c.cohortId + '.json', bytes(JSON.stringify(sets)))
    seen.add(c.cohortId)
  }
  for (const resource of spec.sharedResources) {
    for (const subset of resource.cohortSubsets ?? []) {
      requireField(seen.has(subset.targetCohortId), 'Unresolved subset cohort ' + subset.targetCohortId)
      seen.add(subset.cohortId)
    }
    for (const nc of resource.negativeControlOutcomes?.negativeControlOutcomeCohortSet ?? []) seen.add(Number(nc.cohortId))
  }
  JSON.stringify(spec.moduleSpecifications, (key, value) => {
    if (/^(?:target|outcome|comparator|cohort|exposure)(?:Cohort)?Ids?$/i.test(key)) {
      for (const id of Array.isArray(value) ? value : [value]) {
        if (Number(id) > 0) requireField(seen.has(Number(id)), 'Unresolved cohort ' + id)
      }
    }
    return value
  })
  JSON.stringify(spec, safe)
  return dependencies
}
export async function exportStudy(studyId: string, name: string, spec: unknown, lock: string, network = false) {
  const dependencies = checkSpec(spec)
  requireField(/^[A-Za-z0-9_.:-]{1,160}$/.test(studyId) && name.trim() && JSON.parse(lock)?.R?.Version, 'Missing study identity or lockfile')
  const files = new Map([
    ...dependencies,
    [specification, bytes(JSON.stringify(spec))],
    [environment, bytes(lock)],
    ['site.example.json', bytes(JSON.stringify({
      datasetId: 'site', dbms: 'postgresql', connectionString: 'jdbc:postgresql://localhost:5432/omop',
      userEnv: 'CDM_USER', passwordEnv: 'CDM_PASSWORD', driverPath: '/site/postgresql.jar',
      driverSha256: '<sha256>', cdmDatabaseSchema: 'cdm', workSchemaPrefix: 'sibyl', minCellCount: 5, maxCores: 1,
    }, null, 2))],
    ['README.md', bytes('Copy site.example.json to site.yml outside this ZIP and configure your site.\n' +
      'Set CDM_USER and CDM_PASSWORD in your environment. Keep site.yml private.\n' +
      'sibyl-runner run study.zip --config site.yml --output results.zip' + (network ? ' --network' : '') + '\n')],
  ])
  const hashes: Record<string, string> = {}
  for (const [key, value] of files) hashes[key] = await digest(value)
  const manifest: StudyManifest = {
    studyId, name, revision: hashes[specification], specificationSha256: hashes[specification],
    schemaVersion: '1.0', runnerVersion: '1.0', specification, environment, files: hashes,
  }
  files.set('manifest.json', bytes(JSON.stringify(manifest)))
  const blob = writeZip(files)
  requireField(blob.size <= 64 * 1024 * 1024, 'Study exceeds the 64 MiB runner limit')
  return { manifest, blob }
}
export async function readStudy(file: Blob) {
  const { files, m } = await open(file)
  requireField(!m.runnerVersion || ['1.0', '1.0.0'].includes(String(m.runnerVersion)), 'Unsupported runner version')
  requireField(m.specification === specification && m.environment === environment && files.get(environment)?.length &&
    typeof m.name === 'string' && m.name.trim() && object(m.files) && m.files[specification] === m.specificationSha256,
    'Invalid study manifest')
  const spec = parse(files, specification)
  const dependencies = checkSpec(spec)
  for (const [name, bytes] of dependencies) {
    const copy = files.get(name)
    if (copy) requireField(await digest(copy) === await digest(bytes), 'Inconsistent definition ' + name)
  }
  return { manifest: m as unknown as StudyManifest, spec }
}
export async function readResults(file: Blob, expected?: Revision) {
  const { files, m } = await open(file)
  requireField(m.status === 'completed' && (m.method === 'manual' || m.method === 'prefect') &&
    typeof m.runId === 'string' && m.runId.trim(), 'Invalid result manifest')
  if (expected) requireField(m.studyId === expected.studyId && m.revision === expected.revision &&
    m.specificationSha256 === expected.specificationSha256, 'Results belong to a different study revision')
  const execution = parse(files, 'execution.json')
  const { datasetId, environmentSha256, modules } = execution
  requireField(['studyId', 'revision', 'specificationSha256', 'runId', 'method'].every(key => execution[key] === m[key]) &&
    typeof datasetId === 'string' && datasetId.trim() && typeof environmentSha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(environmentSha256) && Array.isArray(modules) && modules.length &&
    modules.every(module => typeof module?.name === 'string' && module.name.trim() && module.status === 'completed') &&
    new Set(modules.map(module => module.name)).size === modules.length, 'Invalid execution provenance')
  const validation = parse(files, 'validation.json')
  requireField(validation.valid === true && validation.status === 'passed', 'Result validation failed')
  const data = new Map<string, Uint8Array>()
  for (const [name, value] of files) {
    if (name === 'execution.json' || name === 'validation.json') continue
    requireField(name.startsWith('results/'), 'Unexpected result file')
    data.set(name.slice(8), value)
  }
  requireField(data.size, 'Missing result payload')
  const gzip = data.get('results.db.gz')
  const zip = data.get('results.zip')
  if (gzip || zip) requireField(data.size === 1, 'Ambiguous result payload')
  if (gzip) requireField(gzip[0] === 31 && gzip[1] === 139, 'Invalid database payload')
  const payload = gzip ? new Blob([new Uint8Array(gzip)], { type: 'application/gzip' })
    : zip ? new Blob([new Uint8Array(zip)], { type: 'application/zip' }) : writeZip(data)
  if (zip) await readZip(payload)
  return { manifest: m as unknown as ResultManifest, payload, execution: { ...execution, datasetId, environmentSha256 }, payloadName: gzip ? 'results.db.gz' : 'results.zip' }
}

export interface Capabilities {
  environmentSha256?: string
  mode: 'designer' | 'legacy' | 'prefect'
  discovery: boolean
  datasets: Array<{ id: string; name: string }>
}
export interface Run {
  id: string
  studyId: string
  revision: string
  datasetId: string
  status: string
  createdAt: string
  updatedAt: string
  externalId?: string
  error?: string
}
export interface Start extends Revision {
  network?: boolean
  spec: object
  datasetId: string
  environment: string
  idempotencyKey: string
}
export const executionPath = '/plugins/ohdsi/execution'
export function executionClient(headers: () => Record<string,string> | Promise<Record<string,string>>) {
  async function request(path: string, init?: RequestInit) {
    const response = await fetch(executionPath + path, { ...init, headers: { ...await headers(), ...init?.headers } })
    if (response.status === 404 && path === '/capabilities') return Response.json({mode:'legacy',discovery:false,datasets:[]})
    if (!response.ok) throw Error('Execution request failed (' + response.status + ')')
    return response
  }
  const json = async <T>(path: string, init?: RequestInit): Promise<T> => (await request(path, init)).json()
  const run = (id: string) => '/runs/' + encodeURIComponent(id)
  return {
    capabilities: () => json<Capabilities>('/capabilities'),
    runs: () => json<Run[]>('/runs'),
    run: (id: string) => json<Run>(run(id)),
    start: (body: Start) => json<Run>('/runs', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)}),
    logs: (id: string) => json<{logs:string[]}>(run(id) + '/logs'),
    cancel: (id: string) => json<Run>(run(id) + '/cancel', {method:'POST'}),
    retry: (id: string) => json<Run>(run(id) + '/retry', {method:'POST'}),
    results: async (id: string) => (await request(run(id) + '/results')).blob(),
    importResults: (file: Blob, ref: Revision, datasetId?: string) => {
      const {studyId, revision, specificationSha256} = ref
      const query = new URLSearchParams({studyId,revision,specificationSha256})
      if (datasetId) query.set('datasetId',datasetId)
      return json<Run>('/results/import?' + query, {method:'POST', headers:{'Content-Type':'application/zip'}, body:file})
    },
  }
}
