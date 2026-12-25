import StrategusApp from '../src/StrategusApp.vue'
import { useStudiesStore } from '../src/store/useStudiesStore'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h, nextTick } from 'vue'
import { clickAction, dialog, render, root, seedCohorts, store } from './panelFixture'
import StudyAssistant from '../src/pythia/StudyAssistant.vue'
import { registerTools } from '../src/pythia/tools'

const registry = () => window.__pythiaClientTools!
const call = (name: string, args?: Record<string, unknown>) => registry().call('sibyl_' + name, args)
async function read(name: string, args?: Record<string, unknown>) {
  const response = await call(name, args)
  expect(response.isError, response.content[0].text).toBe(false)
  return JSON.parse(response.content[0].text)
}
async function edit(studyName = 'Proposed') {
  return { revision: (await read('get_study')).revision, operations: [{ op: 'setMetadata', studyName }] }
}
beforeEach(() => { window.__sibylPythiaEnabled = true })
afterEach(() => {
  delete window.__sibylPythiaEnabled
  delete window.__pythiaClientTools
})

it('advertises bounded study tools, restores host tools and invalidates old calls', async () => {
  const other = { name: 'other', description: 'host tool', inputSchema: {} }
  const previous = { version: 1 as const, list: () => [other], call: vi.fn(async () => ({ content: [] })) }
  window.__pythiaClientTools = previous
  const first = registerTools(store, vi.fn())
  const old = registry()
  const tools = old.list()
  expect(tools).toHaveLength(13)
  expect(tools.every(t => JSON.stringify(t.inputSchema).length <= 32000)).toBe(true)
  await old.call('other')
  expect(previous.call).toHaveBeenCalledWith('other', {})
  first.dispose()
  expect(registry()).toBe(previous)
  const next = registerTools(store, vi.fn())
  expect(registry().studySession).not.toEqual(old.studySession)
  expect((await old.call('sibyl_get_study')).isError).toBe(true)
  first.dispose()
  expect(next.active()).toBe(true)
  next.dispose()
})

it('exposes design and panel context without patient counts, paths or raw expressions', async () => {
  await render(StudyAssistant)
  seedCohorts()
  store.cohorts[0].subjectCount = 123456
  store.cohorts[0].cohortDefinition = '{"private":true}'
  store.plpValidationSettings.validationDesigns = [{ plpModelPath: '/private', targetId: null,
    outcomeId: null, recalibrate: 'none', runCovariateSummary: false }]
  const study = await read('get_study')
  expect(study.cohorts[0]).toEqual({ cohortId: 12, cohortName: 'Exposed', role: 'Target' })
  expect((await read('get_study_summary')).revision).toEqual(study.revision)
  expect(await read('list_study_types')).toHaveLength(8)
  const modules = Object.keys(await read('list_modules'))
  expect(modules).toHaveLength(9)
  for (const module of modules) {
    const info = await read('get_module_schema', { module })
    expect(info.schema.type).toBe('object')
    expect(info.settings).toBeDefined()
    expect(JSON.stringify(info)).not.toContain('/private')
  }
  expect((await call('get_module_schema', { module: 'constructor' })).isError).toBe(true)
  expect((await read('get_validation')).canExport).toBe(false)
  expect((await read('get_export_preview')).type).toBe('AnalysisSpecifications')
  expect(await read('navigate', { panel: 'tar' })).toEqual({ activePanel: 'tar' })
  expect((await read('get_editor_context')).activePanel).toBe('tar')
  expect((await call('navigate', { panel: 'run' })).isError).toBe(true)
  expect((await call('apply')).isError).toBe(true)
})

it('requires local acceptance, preserves navigation, and supports undo', async () => {
  await render(StudyAssistant)
  store.activePanel = 'setup'
  const args = await edit()
  expect((await read('validate_proposal', args)).status).toBe('simulated')
  expect(document.body.textContent).not.toContain('Apply changes')
  expect((await read('propose_changes', args)).status).toBe('pending')
  expect((await call('propose_changes', args)).isError).toBe(true)
  expect(store.studyName).toBe('')
  await clickAction(dialog(), 'Apply changes')
  expect(store.studyName).toBe('Proposed')
  expect(store.activePanel).toBe('setup')
  expect((await call('propose_changes', args)).isError).toBe(true)
  await clickAction(root, 'Undo changes')
  expect(store.studyName).toBe('')
})

it('protects manual edits during review and after acceptance', async () => {
  await render(StudyAssistant)
  await read('propose_changes', await edit())
  store.studyName = 'Manual'
  await nextTick()
  expect(dialog().textContent).toContain('draft has changed')
  await clickAction(dialog(), 'Reject')
  expect(store.studyName).toBe('Manual')
  await read('propose_changes', await edit())
  await clickAction(dialog(), 'Apply changes')
  store.description = 'New text'
  await nextTick()
  expect(root.textContent).not.toContain('Undo changes')
})

it('rejects missing cohorts and a stale WebAPI lookup', async () => {
  await render(StudyAssistant)
  const args = { revision: (await read('get_study')).revision,
    operations: [{ op: 'addCohort', cohortId: 45, role: 'Target' }] }
  const fetch = vi.fn().mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json([{ id: 45, name: 'Users' }]))
    .mockImplementationOnce(() => {
      store.studyName = 'Changed'
      return Response.json({ expression: { ConceptSets: [] } })
    })
  vi.stubGlobal('fetch', fetch)
  expect((await call('propose_changes', args)).content[0].text).toContain('unavailable')
  expect((await call('propose_changes', args)).content[0].text).toContain('changed during lookup')
  expect(store.cohorts).toHaveLength(0)
  window.__sibylPythiaEnabled = false
  expect((await call('get_study')).isError).toBe(true)
})

it('searches only the allowed WebAPI catalogue and returns IDs and names', async () => {
  await render(StudyAssistant)
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([
    { id: 11, name: 'Stroke', description: 'private' }, { id: 12, name: 'Users' },
  ])))
  expect((await call('search_cohorts', { query: ' ' })).isError).toBe(true)
  expect(await read('search_cohorts', { query: 'STRO' })).toEqual([{ id: 11, name: 'Stroke' }])
})

it('starts from the type picker and isolates changes across accounts, studies and close', async () => {
  const open = vi.fn()
  window.addEventListener('sibyl:pythia-open', open)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }))
  history.replaceState({}, '', '/?new=1')
  try {
    await render({ render: () => h(StrategusApp, { authContext: null, messageBus: null }) })
    expect(window.__pythiaClientTools).toBeUndefined()
    await clickAction(dialog(), 'Design with Pythia')
    expect(open).toHaveBeenCalledTimes(1)
    const first = registry()
    const change = await edit()
    await read('propose_changes', change)
    for (const state of [false, true]) {
      window.__sibylPythiaEnabled = state
      window.dispatchEvent(new Event('sibyl:pythia-enabled'))
    }
    await nextTick()
    expect(registry().studySession).not.toBe(first.studySession)
    expect((await first.call('sibyl_get_study')).isError).toBe(true)
    expect((await call('propose_changes', change)).isError).toBe(true)
    const second = registry()
    const studies = useStudiesStore()
    studies.currentRowId = 'another-study'
    await nextTick()
    expect(registry().studySession).not.toBe(second.studySession)
    studies.mode = 'list'
    await nextTick()
    expect(window.__pythiaClientTools).toBeUndefined()
  } finally {
    history.replaceState({}, '', '/')
    window.removeEventListener('sibyl:pythia-open', open)
  }
})

it('never relays raw WebAPI failure details to chat', async () => {
  await render(StudyAssistant)
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('sensitive details')))
  const result = await call('search_cohorts', { query: 'Users' })
  expect(result.isError).toBe(true)
  expect(result.content[0].text).not.toContain('sensitive details')
})
