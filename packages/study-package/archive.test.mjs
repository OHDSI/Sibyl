import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { deflateRawSync } from 'node:zlib'
import { readFile, readdir } from 'node:fs/promises'
import { exportStudy, readStudy, readResults, studyRevision } from './src/index.ts'
import { writeZip, readZip } from './src/zip.ts'

const lock = await readFile(new URL('../../execution/hades/renv.lock', import.meta.url), 'utf8')
const spec = {
  sharedResources: [{ cohortDefinitions: [{ cohortId: 1, cohortDefinition: '{"ConceptSets":[]}' }] }],
  moduleSpecifications: [{ module: 'CohortGeneratorModule', settings: {generateStats: false} }],
}
const bytes = value => Buffer.from(JSON.stringify(value))
const hash = value => createHash('sha256').update(value).digest('hex')
const ref = await studyRevision('study', spec)

test('round trips exact specification and lock bytes with stable content identity', async () => {
  const archive = await exportStudy('study', 'Test', spec, lock)
  assert.deepEqual(await readStudy(archive.blob), {manifest: archive.manifest, spec})
  assert.equal(archive.manifest.revision, hash(bytes(spec)))
  assert.equal(archive.manifest.files['environment/renv.lock'], hash(lock))
  const files = await readZip(archive.blob)
  files.set('environment/renv.lock', bytes('changed'))
  await assert.rejects(readStudy(writeZip(files)), /Checksum/)
  files.delete('environment/renv.lock')
  await assert.rejects(readStudy(writeZip(files)), /manifest/)
})

test('blocks unresolved cohorts, duplicate ids and credential fields', async () => {
  const cohort = spec.sharedResources[0].cohortDefinitions[0]
  for (const cohortDefinitions of [[], [{cohortId:1}], [cohort, cohort], [{ ...cohort, cohortDefinition: '{}' }]]) {
    await assert.rejects(exportStudy('study', 'Name', { ...spec, sharedResources:[{cohortDefinitions}] }, lock), /cohort/)
  }
  await assert.rejects(exportStudy('study', 'Name', {...spec, config: {password: 'private'}}, lock), /credentials/)
})

test('rejects traversal, ambiguous names and duplicates in reader and writer', async () => {
  const data = bytes('test')
  for (const invalid of ['../x', '/abc', 'c:/x', 'a\\xx', 'a//b']) {
    assert.throws(() => writeZip(new Map([[invalid, data]])), /unsafe/)
    const blob = writeZip(new Map([['name', data]]))
    const changed = Buffer.from(await blob.arrayBuffer()).toString().replaceAll('name', invalid)
    await assert.rejects(readZip(new Blob([changed])))
  }
  const blob = writeZip(new Map([['file1', data], ['file2', data]]))
  const raw = Buffer.from(await blob.arrayBuffer())
  for (const p of [raw.indexOf('file2'),raw.lastIndexOf('file2')]) raw.write('FILE1', p)
  await assert.rejects(readZip(new Blob([raw])), /unsafe/)
})

// Turn a regular stored entry into a deflated entry, including optional lies
// about its expanded size in both headers.
async function compressed(size = 50000) {
  const data = Buffer.alloc(50000, 65)
  const raw = Buffer.from(await writeZip(new Map([['x', data]])).arrayBuffer())
  const packed = deflateRawSync(data)
  const index = 31 + packed.length
  const file = Buffer.concat([raw.subarray(0,31), packed, raw.subarray(31+data.length)])
  for (const base of [0, index+2]) {
    file.writeUInt16LE(8,base+8)
    file.writeUInt32LE(packed.length,base+18)
    file.writeUInt32LE(size,base+22)
  }
  file.writeUInt32LE(index,file.length-6)
  return new Blob([file])
}
test('accepts compressed results, enforcing both header and actual expansion limits', async () => {
  assert.equal((await readZip(await compressed())).get('x').length, 50000)
  await assert.rejects(readZip(await compressed(2**30)), /unsafe/)
  await assert.rejects(readZip(await compressed(2)), /unsafe/)
})

function results(extra = {}) {
  const identity = {...ref, runId: 'run1', method: 'manual'}
  const files = new Map([
    ['execution.json', bytes({...identity, datasetId: 'site', environmentSha256: hash(lock),
      modules: [{name: 'CohortGeneratorModule', status:'completed'}], ...extra})],
    ['validation.json', bytes({valid:true,status:'passed'})],
    ['results/tables/aggregate.csv', Buffer.from('count\n100\n')],
  ])
  const hashes = Object.fromEntries(Array.from(files, ([name,value]) => [name,hash(value)]))
  files.set('manifest.json', bytes({...identity, status:'completed', schemaVersion:'1.0', files:hashes}))
  return writeZip(files)
}
test('matches completed results to their revision, checks provenance and unwraps viewer files', async () => {
  const verified = await readResults(results(), ref)
  assert.ok((await readZip(verified.payload)).has('tables/aggregate.csv'))
  await assert.rejects(readResults(results(), {...ref, revision:'other'}), /different study/)
  await assert.rejects(readResults(results({runId:'other'}), ref), /provenance/)
  await assert.rejects(readResults(results({modules:[]}), ref), /provenance/)
})

test('exports resolved concepts and rejects references without definitions', async () => {
  const cohort = {cohortId:1, cohortDefinition:{ConceptSets:[{id:12}], Criteria:{CodesetId:12}}}
  const design = {...spec,sharedResources:[{cohortDefinitions:[cohort]}]}
  const archive = await exportStudy('study', 'Network', design, lock, true)
  const contents = await readZip(archive.blob)
  assert.deepEqual(JSON.parse(new TextDecoder().decode(contents.get('concepts/1.json'))), [{id:12}])
  assert.ok(contents.has('cohorts/1.json'))
  assert.match(new TextDecoder().decode(contents.get('README.md')), /--network/)
  cohort.cohortDefinition.Criteria.CodesetId = 13
  await assert.rejects(exportStudy('study', 'Name', design, lock), /concept set/)
  const moduleSpecifications = [{module:'CohortDiagnosticsModule',settings:{cohortIds:[2]}}]
  await assert.rejects(exportStudy('study', 'Name', {...spec,moduleSpecifications}, lock), /Unresolved cohort 2/)
})

test('round trips OHDSI references including string-valued negative control IDs and evidence synthesis', async () => {
  const fixtures = new URL('../../plugins/strategus/tests/fixtures/', import.meta.url)
  const names = (await readdir(fixtures)).filter(name => name.endsWith('.json'))
  assert.ok(names.includes('anti-vegf-kidney.json'))
  for (const name of names) {
    const design = JSON.parse(await readFile(new URL(name, fixtures), 'utf8'))
    const archive = await exportStudy('study',name,design,lock)
    assert.deepEqual((await readStudy(archive.blob)).spec,design,name)
  }
})
