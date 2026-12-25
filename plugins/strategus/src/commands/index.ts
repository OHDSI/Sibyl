import { createPinia, getActivePinia, setActivePinia } from 'pinia';
import { useStrategusStore, type CohortEntry, type CohortRole } from '../store/useStrategusStore';
import { applyStudyTypePreset, type ModuleKey } from '../services/StudyTypePresets';
import { syncOutcomeEntry } from './outcomes';
import { operations, type Operation } from './schema';

export { operationsSchema, moduleSchemas, type Operation } from './schema';
export type ResolvedCohort = Pick<CohortEntry, 'cohortId' | 'cohortName' | 'cohortDefinition'>;
type Draft = Omit<ReturnType<typeof useStrategusStore>['$state'], 'activePanel'>;
export const fields = {
  CohortDiagnostics: 'cohortDiagnosticsSettings', Characterization: 'characterizationSettings',
  CohortIncidence: 'cohortIncidenceSettings', CohortMethod: 'cohortMethodSettings', SCCS: 'sccsSettings',
  PLP: 'plpSettings', PLPValidation: 'plpValidationSettings', TreatmentPatterns: 'treatmentPatternsSettings',
  EvidenceSynthesis: 'evidenceSynthesisSettings',
} as const satisfies Record<ModuleKey, keyof Draft>;

function parse(input: unknown) {
  if (!Array.isArray(input) || input.length > 50 || JSON.stringify(input).length > 128_000) {
    throw Error('Invalid operation batch. Use at most 50 operations and 128,000 characters.');
  }
  const result = operations.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw Error('Invalid operation at ' + (issue.path.join('.') || 'operations') + '. Check the operation name, fields and allowed values.');
  }
  return result.data;
}

export function cohortIdsToResolve(input: unknown): number[] {
  return [...new Set(parse(input).flatMap(o => o.op === 'addCohort' ? [o.cohortId] : []))];
}

function cohort(draft: Draft, id: number, role?: CohortRole) {
  const row = draft.cohorts.find(c => c.cohortId === id);
  if (!row) throw Error('Unknown cohort ' + id);
  if (role && row.role !== role) throw Error('Cohort ' + id + ' must have role ' + role);
  return row;
}

function unique(ids: number[], label: string) {
  if (new Set(ids).size !== ids.length) throw Error('Duplicate ' + label);
}

function ordered(start: number, end: number, label: string) {
  if (start > end) throw Error(label + ' start must not exceed its end');
}

function checkSettings(draft: Draft, key: ModuleKey) {
  switch (key) {
    case 'CohortDiagnostics': {
      const { temporalStartDays: starts, temporalEndDays: ends, cohortIds } = draft.cohortDiagnosticsSettings;
      if (starts.length !== ends.length) throw Error('Temporal start and end lists must have the same length');
      starts.forEach((start, i) => ordered(start, ends[i], 'Temporal window'));
      cohortIds.forEach(id => cohort(draft, id));
      unique(cohortIds, 'diagnostic cohort');
      break;
    }
    case 'CohortIncidence': {
      const { ageBreaks } = draft.cohortIncidenceSettings;
      if (ageBreaks.some((age, i) => i > 0 && age <= ageBreaks[i - 1])) throw Error('Age breaks must increase');
      break;
    }
    case 'CohortMethod': {
      const { analyses, covariateWindows } = draft.cohortMethodSettings;
      unique(analyses.map(a => a.analysisId), 'analysis ID');
      for (const a of analyses) {
        if (a.startAnchor === a.endAnchor) ordered(a.riskWindowStart, a.riskWindowEnd, 'Risk window');
      }
      ordered(covariateWindows.longTermStartDays, covariateWindows.shortTermStartDays, 'Long-term covariate');
      ordered(covariateWindows.shortTermStartDays, covariateWindows.endDays, 'Short-term covariate');
      break;
    }
    case 'SCCS':
      unique(draft.sccsSettings.analyses.map(a => a.analysisId), 'analysis ID');
      for (const a of draft.sccsSettings.analyses) {
        for (const w of a.eraWindows) {
          if (w.startAnchor === w.endAnchor) ordered(w.start, w.end, 'Era window');
        }
      }
      break;
    case 'EvidenceSynthesis': {
      const { analyses } = draft.evidenceSynthesisSettings;
      unique(analyses.map(a => a.evidenceSynthesisAnalysisId), 'analysis ID');
      for (const a of analyses) {
        if (a.burnIn !== undefined && a.chainLength !== undefined && a.burnIn >= a.chainLength) {
          throw Error('Burn-in must be shorter than the chain');
        }
      }
      break;
    }
    case 'PLPValidation':
      for (const d of draft.plpValidationSettings.validationDesigns) {
        if (!d.plpModelPath) throw Error('Configure a model in the editor first');
        cohort(draft, d.targetId!, 'Target');
        cohort(draft, d.outcomeId!, 'Outcome');
      }
      break;
    case 'TreatmentPatterns':
      unique(draft.treatmentPatternsSettings.cohortRoles.map(r => r.cohortId), 'treatment cohort');
      break;
  }
}

function applySettings(draft: Draft, action: Extract<Operation, {op: 'setModuleSettings'}>) {
  const settings = draft[fields[action.module]];
  for (const [key, value] of Object.entries(action.settings)) {
    if (key === 'validationDesigns') {
      const designs = draft.plpValidationSettings.validationDesigns;
      if (value.length !== designs.length) throw Error('Only existing validation designs may be edited');
      designs.forEach((d, i) => Object.assign(d, value[i]));
    } else if (key === 'cohortRoles') {
      draft.treatmentPatternsSettings.cohortRoles = value.map((r: {cohortId: number; type: 'target' | 'event' | 'exit'}) =>
        ({ ...r, cohortName: cohort(draft, r.cohortId).cohortName }));
    } else if (key === 'analyses' && action.module === 'SCCS') {
      const prior = draft.sccsSettings.analyses;
      draft.sccsSettings.analyses = value.map((a: typeof prior[number]) =>
        ({ ...a, importedIndex: prior.find(old => old.analysisId === a.analysisId)?.importedIndex ?? null }));
    } else if (typeof value === 'object' && !Array.isArray(value)) {
      // Preserve unrelated feature flags and day offsets.
      Object.assign(Reflect.get(settings, key), value);
    } else {
      Reflect.set(settings, key, value);
    }
  }
}

function requireBlank(draft: Draft) {
  const previous = getActivePinia();
  try {
    const defaults = useStrategusStore(createPinia()).snapshot();
    for (const [field, value] of Object.entries(defaults)) {
      if (JSON.stringify(Reflect.get(draft, field)) !== JSON.stringify(value)) {
        throw Error('Study type can only be applied to a blank draft');
      }
    }
  } finally {
    setActivePinia(previous);
  }
}

function apply(draft: Draft, action: Operation, resolved: ResolvedCohort[]) {
  switch (action.op) {
    case 'setStudyType':
      requireBlank(draft);
      applyStudyTypePreset(draft, action.studyType);
      break;
    case 'setMetadata': {
      const { op, ...patch } = action;
      Object.assign(draft, patch);
      break;
    }
    case 'addCohort': {
      const found = resolved.find(r => r.cohortId === action.cohortId);
      if (!found?.cohortDefinition || !found.cohortName.trim()) throw Error('Resolve WebAPI cohort ' + action.cohortId + ' first');
      let expression: unknown;
      try {
        expression = JSON.parse(found.cohortDefinition);
      } catch {
        // JSON.parse errors can include the original WebAPI expression.
        throw Error('Invalid cohort definition');
      }
      if (!expression || typeof expression !== 'object' || Array.isArray(expression)) throw Error('Invalid cohort definition');
      const { cohortId, cohortName, cohortDefinition } = found;
      draft.cohorts.push({ cohortId, cohortName, cohortDefinition, subjectCount: null, role: action.role });
      if (action.role === 'Outcome') draft.outcomes = syncOutcomeEntry(draft.outcomes, cohortId, true);
      break;
    }
    case 'setCohortRole': {
      const row = cohort(draft, action.cohortId);
      if (row.role === 'Outcome' || action.role === 'Outcome') {
        draft.outcomes = syncOutcomeEntry(draft.outcomes, row.cohortId, action.role === 'Outcome');
      }
      row.role = action.role;
      break;
    }
    case 'removeItem': {
      const rows = action.kind === 'cohort' ? draft.cohorts : action.kind === 'outcome' ? draft.outcomes : draft.negativeControls;
      const index = rows.findIndex(r => Number(r.cohortId) === action.cohortId);
      if (index === -1) throw Error('Unknown ' + action.kind + ' ' + action.cohortId);
      rows.splice(index, 1);
      break;
    }
    case 'setOutcomes':
      draft.outcomes = action.outcomes;
      break;
    case 'setComparisons':
      draft.comparisons = action.comparisons;
      break;
    case 'setNegativeControls':
      draft.negativeControls = action.negativeControls.map(next => {
        const original = draft.negativeControls.find(n => Number(n.cohortId) === next.cohortId
          && Number(n.outcomeConceptId) === next.outcomeConceptId);
        return { ...original, ...next };
      });
      draft.ncDetectOnDescendants = action.ncDetectOnDescendants ?? draft.ncDetectOnDescendants;
      draft.ncOccurrenceType = action.ncOccurrenceType ?? draft.ncOccurrenceType;
      break;
    case 'setTimeAtRisk': {
      for (const w of action.windows) {
        if (w.startAnchor === w.endAnchor) ordered(w.riskWindowStart, w.riskWindowEnd, 'Time at risk');
      }
      const field = action.module === 'CohortIncidence' ? 'cohortIncidenceTars'
        : action.module === 'PLP' ? 'plpTimeAtRiskOverride'
        : action.module === 'SCCS' ? 'sccsTimeAtRiskOverride' : 'timeAtRisk';
      draft[field] = action.windows;
      break;
    }
    case 'setModule':
      draft.enabledModules[action.module] = action.enabled;
      break;
    case 'setModuleSettings':
      applySettings(draft, action);
      break;
  }
}

function checkDesign(before: Draft, draft: Draft) {
  const ids = draft.cohorts.map(c => c.cohortId);
  unique([...ids, ...draft.negativeControls.map(n => Number(n.cohortId))], 'cohort ID');
  unique(draft.outcomes.map(o => o.cohortId), 'outcome');
  for (const o of draft.outcomes) cohort(draft, o.cohortId, 'Outcome');
  for (const c of draft.comparisons) {
    cohort(draft, c.targetId, 'Target');
    cohort(draft, c.comparatorId, 'Comparator');
    if (c.indicationId !== null) cohort(draft, c.indicationId, 'Indication');
    if (c.minAge !== null && c.maxAge !== null) ordered(c.minAge, c.maxAge, 'Age range');
  }
  for (const row of draft.cohortSubsetAssignments) cohort(draft, row.cohortId);
  for (const def of draft.cohortSubsetDefinitions) {
    for (const op of def.operators) op.cohortIds?.forEach(id => cohort(draft, id));
  }
  draft.cohortDiagnosticsSettings.cohortIds.forEach(id => cohort(draft, id));
  draft.treatmentPatternsSettings.cohortRoles.forEach(r => cohort(draft, r.cohortId));
  for (const d of draft.plpValidationSettings.validationDesigns) {
    if (d.targetId !== null) cohort(draft, d.targetId, 'Target');
    if (d.outcomeId !== null) cohort(draft, d.outcomeId, 'Outcome');
  }
  for (const analysis of draft.cohortIncidenceAnalyses) {
    analysis.targets.forEach(id => cohort(draft, id, 'Target'));
    const windows = draft.cohortIncidenceTars.length || draft.timeAtRisk.length;
    if (analysis.tars.some(i => i > windows) ||
        analysis.outcomes.some(i => !draft.outcomes[i - 1] || before.outcomes[i - 1]?.cohortId !== draft.outcomes[i - 1].cohortId)) {
      throw Error('This change would break an incidence analysis reference');
    }
  }
}

// Compare final values only. Never include cohort expressions, counts, paths
// or passthrough data in the user-facing diff.
function diff(before: unknown, after: unknown, path: string, changes: string[]) {
  if (before === after) return;
  if (before && typeof before === 'object' || after && typeof after === 'object') {
    const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
    for (const key of keys) {
      if (['cohortDefinition', 'subjectCount', 'plpModelPath', 'moduleRawSettings', 'moduleRawProvenance', 'sourceSpec'].includes(key)) continue;
      const title = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());
      const label = /^\d+$/.test(key) ? ' #' + (Number(key) + 1) : (path ? ' · ' : '') + title;
      diff(Reflect.get(before ?? {}, key), Reflect.get(after ?? {}, key), path + label, changes);
    }
  } else {
    const display = (value: unknown) => value == null ? '—' : JSON.stringify(value);
    changes.push(path + ': ' + display(before) + ' → ' + display(after));
  }
}

export function prepare(snapshot: Record<string, unknown>, input: unknown, resolved: ResolvedCohort[] = []) {
  const actions = parse(input);
  const after: Record<string, unknown> = structuredClone(snapshot);
  const draft = after as Draft;
  const modules = new Set<ModuleKey>();
  let designChanged = false;
  for (const action of actions) {
    apply(draft, action, resolved);
    if (action.op === 'setModuleSettings') modules.add(action.module);
    if (['setComparisons', 'setOutcomes', 'addCohort', 'setCohortRole', 'setNegativeControls', 'removeItem', 'setTimeAtRisk'].includes(action.op)) {
      designChanged = true;
    }
  }
  if (draft.studyStartDate && draft.studyEndDate && draft.studyStartDate > draft.studyEndDate) {
    throw Error('Study start must not follow study end');
  }
  if (designChanged) checkDesign(snapshot as Draft, draft);
  modules.forEach(key => checkSettings(draft, key));
  const changes: string[] = [];
  diff(snapshot, after, '', changes);
  if (!changes.length) throw Error('No changes to preview');
  return { after, changes };
}
