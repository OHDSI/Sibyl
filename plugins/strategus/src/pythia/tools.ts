import { ALL_MODULE_KEYS, STUDY_TYPE_PRESETS } from '../services/StudyTypePresets'
import { serializeSpec } from '../services/SpecSerializer'
import { useValidation } from '../store/validation'
import type { useStrategusStore } from '../store/useStrategusStore'
import type { SidebarItem } from '../models/Validation'
import { fetchCohortDefinitionExpression, fetchCohortDefinitionList } from '../api/webapiClient'
import { fields, cohortIdsToResolve, moduleSchemas, operationsSchema, prepare } from '../commands'

type Store = ReturnType<typeof useStrategusStore>
type Snapshot = ReturnType<Store['snapshot']>
type Args = Record<string, unknown>
interface Descriptor { name: string; description: string; inputSchema: Args }
interface Result { content: { type: string; text: string }[]; isError?: boolean }
interface Registry {
  version: 1
  studySession?: string
  list(): Descriptor[]
  call(name: string, args?: Args): Promise<Result>
}
declare global {
  interface Window {
    __pythiaClientTools?: Registry
    __sibylPythiaEnabled?: boolean
  }
}

const panels: SidebarItem[] = ['overview', 'study', 'modules', 'setup', 'cohorts', 'comparisons',
  'outcomes', 'tar', 'export', 'cohortDiagnostics', 'characterization', 'cohortIncidence',
  'cohortMethod', 'sccs', 'plp', 'plpValidation', 'treatmentPatterns', 'evidenceSynthesis']

// A restored specification can contain additional fields, including local
// model paths. Only expose the keys the corresponding command accepts.
interface Shape { properties?: Record<string, Shape>; items?: Shape }
function editable(value: unknown, schema: Shape): unknown {
  if (Array.isArray(value)) return schema.items ? value.map(v => editable(v, schema.items!)) : []
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(schema.properties ?? {})
    .filter(([key]) => Object.hasOwnProperty.call(value, key))
    .map(([key, child]) => [key, editable(Reflect.get(value, key), child)]))
}

function descriptor(name: string, description: string, properties: Args = {}): Descriptor {
  return { name: 'sibyl_' + name, description, inputSchema: {
    type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
  } }
}
const proposal = { revision: { type: 'string' }, operations: operationsSchema }
const descriptors = [
  descriptor('get_study', 'Read the current visual study design and its revision before proposing changes.'),
  descriptor('get_editor_context', 'Get the active panel, draft revision and available panels.'),
  descriptor('get_validation', 'Check editor readiness and issues by panel.'),
  descriptor('list_study_types', 'List presets for a new, blank study.'),
  descriptor('search_cohorts', 'Find up to 20 existing WebAPI cohorts by name. Confirm ambiguous matches.',
    { query: { type: 'string', minLength: 1, maxLength: 200 } }),
  descriptor('list_modules', 'List Strategus modules and whether each is enabled.'),
  descriptor('get_module_schema', 'Get editable settings schema and current configuration for one module.',
    { module: { type: 'string', enum: ALL_MODULE_KEYS } }),
  descriptor('navigate', 'Show a visual editor panel.', { panel: { type: 'string', enum: panels } }),
  descriptor('get_study_summary', 'Summarize current design and module selection.'),
  descriptor('get_export_preview', 'Inspect serialized specification structure without exporting or saving.'),
  descriptor('validate_proposal', 'Simulate study operations and report remaining issues without opening review.', proposal),
  descriptor('propose_changes', 'Show one batch for human review. Pending until the user applies in Sibyl. Never saves.', proposal),
]

function validation(snapshot: Snapshot) {
  // Evaluate the same rules as the sidebar without touching the live editor.
  const draft = snapshot as unknown as Store
  const rules = useValidation({
    ...draft,
    cohortsByRole: role => draft.cohorts.filter(c => c.role === role),
    isModuleEnabled: name => draft.enabledModules[name],
  } as Store)
  const issues = panels.filter(p => !['overview', 'study', 'modules', 'export'].includes(p))
    .map(panel => ({ panel, ...rules.statusFor(panel) }))
    .filter(i => i.status === 'warning' || i.status === 'error')
  return { canExport: rules.canExport.value, issues }
}

export interface Review {
  before: Snapshot
  after: Snapshot
  changes: string[]
  issues: ReturnType<typeof validation>['issues']
}

function lookupFailed(): never {
  // Parsing and network failures can contain excerpts from response bodies.
  throw new Error('WebAPI cohort lookup failed. Check access and try again.')
}

async function resolveCohorts(operations: unknown) {
  const ids = cohortIdsToResolve(operations)
  if (!ids.length) return []
  const list = await fetchCohortDefinitionList().catch(lookupFailed)
  return Promise.all(ids.map(async cohortId => {
    const row = list.find(c => c.id === cohortId)
    if (!row) throw new Error('Cohort unavailable in WebAPI')
    return { cohortId, cohortName: row.name, cohortDefinition: await fetchCohortDefinitionExpression(cohortId).catch(lookupFailed) }
  }))
}

function result(value: unknown, isError = false): Result {
  return { content: [{ type: 'text', text: JSON.stringify(value) }], isError }
}

export function registerTools(store: Store, review: (data: Review) => void) {
  const previous = window.__pythiaClientTools
  const studySession = crypto.randomUUID()
  let fingerprint = ''
  let revision = ''
  let reviewing = false
  function checkRevision() {
    const current = JSON.stringify(store.snapshot())
    if (current !== fingerprint) {
      fingerprint = current
      revision = crypto.randomUUID()
    }
    return revision
  }

  async function dispatch(name: string, args: Args) {
    const current = checkRevision()
    const { studyName, studyType, enabledModules, studyStartDate, studyEndDate } = store
    // Explicit allowlist. Never include raw imported settings, provenance,
    // patient counts, Circe expressions, authentication or host objects.
    const summary = { revision: current, studyName, studyType, enabledModules, studyStartDate, studyEndDate,
      cohorts: store.cohorts.map(({ cohortId, cohortName, role }) => ({ cohortId, cohortName, role })) }
    switch (name) {
      case 'sibyl_get_study_summary': return summary
      case 'sibyl_get_study': return { ...summary, description: store.description, comparisons: store.comparisons,
        outcomes: store.outcomes, timeAtRisk: store.timeAtRisk, negativeControls: store.negativeControls.map(
          ({ cohortId, cohortName, outcomeConceptId }) => ({ cohortId, cohortName, outcomeConceptId })),
        sccsTimeAtRiskOverride: store.sccsTimeAtRiskOverride, plpTimeAtRiskOverride: store.plpTimeAtRiskOverride }
      case 'sibyl_get_editor_context': return { revision: current, activePanel: store.activePanel, panels }
      case 'sibyl_search_cohorts': {
        const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
        if (!query || query.length > 200) throw new Error('Enter a cohort name')
        return (await fetchCohortDefinitionList().catch(lookupFailed)).filter(c => c.name.toLowerCase().includes(query))
          .slice(0, 20).map(({ id, name }) => ({ id, name }))
      }
      case 'sibyl_list_modules': return enabledModules
      case 'sibyl_list_study_types': return STUDY_TYPE_PRESETS
      case 'sibyl_get_validation': return validation(store.snapshot())
      case 'sibyl_get_module_schema': {
        const index = ALL_MODULE_KEYS.findIndex(key => key === args.module)
        if (index < 0) throw new Error('Unknown module')
        const key = ALL_MODULE_KEYS[index]
        const schema = moduleSchemas[key]
        return { schema, settings: editable(store[fields[key]], schema as Shape) }
      }
      case 'sibyl_navigate':
        if (!panels.includes(args.panel as SidebarItem)) throw new Error('Unknown panel')
        store.activePanel = args.panel as SidebarItem
        return { activePanel: store.activePanel }
      case 'sibyl_get_export_preview': {
        const spec = serializeSpec(store as unknown as Parameters<typeof serializeSpec>[0])
        return { ...validation(store.snapshot()), type: spec.attr_class,
          modules: spec.moduleSpecifications.map(m => ({ module: m.module, fields: Object.keys(m.settings) })),
          resources: spec.sharedResources.map(r => r.attr_class[0]) }
      }
      case 'sibyl_validate_proposal':
      case 'sibyl_propose_changes': {
        if (args.revision !== current) throw new Error('Study changed. Read sibyl_get_study again.')
        const before = store.snapshot()
        const rows = await resolveCohorts(args.operations)
        if (!active() || checkRevision() !== current) throw new Error('Study changed during lookup')
        const { after, changes } = prepare(before, args.operations, rows)
        const { issues, canExport } = validation(after)
        const pending = name === 'sibyl_propose_changes'
        if (pending) {
          if (reviewing) throw new Error('Finish the pending review first')
          reviewing = true
          review({ before, after, changes, issues })
        }
        return { status: pending ? 'pending' : 'simulated', changes, issues, canExport }
      }
      default: throw new Error('Unknown study tool')
    }
  }

  function active() {
    return window.__sibylPythiaEnabled && window.__pythiaClientTools === registry
  }
  const registry: Registry = {
    version: 1, studySession,
    list: () => [...descriptors, ...(previous?.list() ?? []).filter(t => !t.name.startsWith('sibyl_'))],
    async call(name, args = {}) {
      if (!active()) return result('Study editor unavailable', true)
      if (!name.startsWith('sibyl_') && previous) return previous.call(name, args)
      try {
        const data = await dispatch(name, args)
        return active() ? result(data) : result('Study closed', true)
      } catch (error) {
        return result(error instanceof Error ? error.message : 'Invalid study request', true)
      }
    },
  }
  window.__pythiaClientTools = registry
  window.dispatchEvent(new Event('sibyl:context'))
  return {
    active,
    finish() { reviewing = false },
    dispose() {
      if (window.__pythiaClientTools !== registry) return
      if (previous) window.__pythiaClientTools = previous
      else delete window.__pythiaClientTools
      window.dispatchEvent(new Event('sibyl:context'))
    },
  }
}
