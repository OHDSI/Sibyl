import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, expect, it } from 'vitest';
import { cohortIdsToResolve, moduleSchemas, operationsSchema, prepare } from '../src/commands';
import { ALL_MODULE_KEYS } from '../src/services/StudyTypePresets';
import { createDefaultCohortMethodAnalysis, createDefaultSccsAnalysis } from '../src/services/DefaultsFactory';
import { serializeSpec } from '../src/services/SpecSerializer';
import { useStrategusStore } from '../src/store/useStrategusStore';

beforeEach(() => setActivePinia(createPinia()));
const rows = [10, 20, 30, 40].map(cohortId => ({
  cohortId, cohortName: 'Cohort ' + cohortId, cohortDefinition: '{"opaque":"private-expression"}',
}));
const additions = ['Target','Comparator','Outcome','Indication'].map((role,i) =>
  ({ op: 'addCohort', role, cohortId: rows[i].cohortId }));
const patch = (module: string, settings: object) => ({op:'setModuleSettings', module, settings});
const tar = {label:'Follow up', startAnchor:'cohort start', endAnchor:'cohort start', riskWindowStart:1, riskWindowEnd:60};

function design() {
  return prepare(useStrategusStore().snapshot(), additions, rows).after;
}

it('advertises a compact command schema and a closed schema for every module', () => {
  expect(JSON.stringify(operationsSchema).length).toBeLessThan(16000);
  expect(JSON.stringify(operationsSchema)).toContain('sibyl_get_module_schema');
  expect(Object.keys(moduleSchemas)).toEqual(ALL_MODULE_KEYS);
  for (const module of ALL_MODULE_KEYS) {
    expect(moduleSchemas[module]).toMatchObject({ type:'object', additionalProperties:false, minProperties:1 });
    expect(() => prepare(design(), [patch(module,{attr_fun:'run'})])).toThrow('Invalid operation');
  }
});

it('applies the real preset on a scratch draft and describes only the net changes', () => {
  const store = useStrategusStore();
  const before = store.snapshot();
  const preset = {op:'setStudyType',studyType:'outcomeIncidence'};
  const preview = prepare(before, [
    preset, {op:'setMetadata',studyName:'Discard me'},
    {op:'setMetadata',studyName:'Incidence',description:'Clinical question',studyStartDate:'2024-01-01',studyEndDate:'2025-12-31'},
    {op:'setModule',module:'Characterization',enabled:false},
  ]);
  expect(useStrategusStore()).toBe(store);
  expect(store.snapshot()).toEqual(before);
  expect(preview.changes.join(' ')).toContain('Incidence');
  expect(preview.changes.join(' ')).not.toContain('Discard me');
  expect(() => prepare(preview.after, [preset])).toThrow('blank draft');
  store.restore(preview.after);
  expect(store.enabledModules.Characterization).toBe(false);
  expect(store.timeAtRisk[0].riskWindowEnd).toBe(365);
  expect(store.cohortIncidenceTars).toEqual([]);
  expect(store.studyName).toBe('Incidence');
});

it('accepts only host-resolved cohort expressions and checks references on the final batch', () => {
  const store = useStrategusStore();
  expect(cohortIdsToResolve([...additions,additions[0]])).toEqual([10,20,30,40]);
  expect(() => prepare(store.snapshot(),additions)).toThrow('Resolve WebAPI');
  expect(() => prepare(store.snapshot(),additions,[{...rows[0],cohortDefinition:'[]'}])).toThrow('Invalid cohort');
  expect(() => cohortIdsToResolve([{...additions[0],cohortDefinition:'{}'}])).toThrow('Invalid operation');
  const before = store.snapshot();
  const { after, changes } = prepare(before, [
    ...additions,
    {op:'setComparisons',comparisons:[{targetId:10,comparatorId:20,indicationId:40,minAge:18,maxAge:65}]},
    {op:'setOutcomes',outcomes:[{cohortId:30,cleanWindow:0}]},
    {op:'setNegativeControls',negativeControls:[{cohortId:100,cohortName:'Control',outcomeConceptId:123}],
      ncOccurrenceType:'all',ncDetectOnDescendants:false},
    ...[undefined,'SCCS','PLP','CohortIncidence'].map(module => ({op:'setTimeAtRisk',module,windows:[tar]})),
  ],rows);
  expect(changes.join(' ')).toContain('Cohort 10');
  expect(changes.join(' ')).not.toContain('private-expression');
  expect(store.snapshot()).toEqual(before);
  store.restore(after);
  expect(store.outcomes).toEqual([{cohortId:30,cleanWindow:0}]);
  expect(store.ncOccurrenceType).toBe('all');
  expect(store.ncDetectOnDescendants).toBe(false);
  expect(store.comparisons[0].genderConceptIds).toEqual([]);
  expect(store.sccsTimeAtRiskOverride).toEqual([tar]);
  expect(store.plpTimeAtRiskOverride).toEqual([tar]);
  expect(store.cohortIncidenceTars).toEqual([tar]);
  expect(serializeSpec(store).sharedResources).toHaveLength(2);
  const remove = {op:'removeItem',kind:'cohort',cohortId:10};
  expect(() => prepare(after,[remove])).toThrow('Unknown cohort');
  const next = prepare(after,[remove,{op:'setComparisons',comparisons:[]},
    {op:'removeItem',kind:'negativeControl',cohortId:100},
    {op:'removeItem',kind:'outcome',cohortId:30}]);
  expect(next.after.negativeControls).toEqual([]);
  expect(next.after.outcomes).toEqual([]);
});

it('mirrors the editor when changing cohort roles and protects positional incidence references', () => {
  const store = useStrategusStore();
  const before = design();
  const role = {op:'setCohortRole',cohortId:10,role:'Outcome'};
  const next = prepare(before,[role,{op:'setCohortRole',cohortId:30,role:'Target'}]);
  expect(next.after.outcomes).toEqual([{cohortId:10,cleanWindow:365}]);
  store.restore(before);
  store.cohortIncidenceAnalyses = [{targets:[10],outcomes:[1],tars:[1]}];
  expect(() => prepare(store.snapshot(),[{op:'setOutcomes',outcomes:[]}])).toThrow('incidence analysis');
  store.cohortSubsetAssignments = [{cohortId:40,subsetIds:[1000]}];
  expect(() => prepare(store.snapshot(),[{op:'removeItem',kind:'cohort',cohortId:40}])).toThrow('Unknown cohort');
});

it('round trips all nine module changes while preserving imported settings and existing model paths', () => {
  const store = useStrategusStore();
  store.restore(design());
  store.moduleRawProvenance.CohortMethodModule = {version:'private-version'};
  store.plpValidationSettings.validationDesigns = [{
    plpModelPath:'/local/private-model', targetId:10, outcomeId:30, recalibrate:'none', runCovariateSummary:false,
  }];
  const before = store.snapshot();
  const { importedIndex: _idx, ...analysis } = createDefaultSccsAnalysis(1);
  const {after,changes} = prepare(before,[
    patch('CohortDiagnostics',{cohortIds:[20],temporalCovariateFeatures:{DemographicsAge:false}}),
    patch('Characterization',{includeTargetBaseline:false}),
    patch('CohortIncidence',{byGender:false,ageBreaks:[10,20,30]}),
    patch('CohortMethod',{analyses:[createDefaultCohortMethodAnalysis(2)],covariateWindows:{shortTermStartDays:-15}}),
    patch('SCCS',{analyses:[{...analysis,naivePeriod:0}]}),
    patch('PLP',{modelType:'randomForest',testFraction:0.3}),
    patch('PLPValidation',{validationDesigns:[{targetId:10,outcomeId:30,recalibrate:'weakRecalibration',runCovariateSummary:true}]}),
    patch('TreatmentPatterns',{cohortRoles:[{cohortId:30,type:'event'}]}),
    patch('EvidenceSynthesis',{alpha:0.01,analyses:[{evidenceSynthesisAnalysisId:1,
      description:'Effect',analysisType:'RandomEffects',sourceMethod:'CohortMethod',likelihoodApproximation:'normal',
      controlType:'outcome',alpha:0.05}]}),
  ]);
  expect(store.snapshot()).toEqual(before);
  expect(changes.join(' ')).not.toContain('private');
  store.restore(after);
  expect(store.cohortDiagnosticsSettings.temporalCovariateFeatures.DemographicsAge).toBe(false);
  expect(store.cohortDiagnosticsSettings.temporalCovariateFeatures.DemographicsGender).toBe(true);
  expect(store.characterizationSettings.includeTargetBaseline).toBe(false);
  expect(store.cohortIncidenceSettings.byGender).toBe(false);
  expect(store.cohortMethodSettings.covariateWindows).toMatchObject({longTermStartDays:-365,shortTermStartDays:-15});
  expect(store.sccsSettings.analyses[0].naivePeriod).toBe(0);
  expect(store.plpSettings.modelType).toBe('randomForest');
  expect(store.plpValidationSettings.validationDesigns[0]).toMatchObject({plpModelPath:'/local/private-model',runCovariateSummary:true});
  expect(store.treatmentPatternsSettings.cohortRoles[0].cohortName).toBe('Cohort 30');
  expect(store.evidenceSynthesisSettings.alpha).toBe(0.01);
  expect(store.moduleRawProvenance.CohortMethodModule.version).toBe('private-version');
});

it.each([
  [[], 'Invalid operation'],
  [[{op:'setMetadata',studyStartDate:'2024-02-30'}], 'Invalid operation'],
  [[{op:'setMetadata',studyStartDate:'2025-01-01',studyEndDate:'2024-01-01'}], 'Study start'],
  [[{op:'setMetadata',studyName:' '}], 'Invalid operation'],
  [[{op:'setMetadata',studyName:'ok',moduleRawSettings:{}}], 'Invalid operation'],
  [[{op:'run'}], 'Invalid operation'],
  [[{op:'setModule',module:'Unknown',enabled:true}], 'Invalid operation'],
  [[{op:'removeItem',kind:'cohort',cohortId:404}], 'Unknown'],
  [[{op:'setTimeAtRisk',windows:[{...tar,riskWindowEnd:0}]}], 'Time at risk'],
  [[{op:'setOutcomes',outcomes:[{cohortId:30,cleanWindow:-1}]}], 'Invalid operation'],
  [[{op:'setOutcomes',outcomes:[{cohortId:10,cleanWindow:0}]}], 'must have role'],
  [[{op:'setComparisons',comparisons:[{targetId:10,comparatorId:20,minAge:70,maxAge:50}]}], 'Age range'],
  [[patch('CohortDiagnostics',{cohortIds:[30,30]})], 'Duplicate'],
  [[patch('CohortDiagnostics',{temporalEndDays:[0]})], 'same length'],
  [[patch('CohortIncidence',{ageBreaks:[0,20,15]})], 'Age breaks'],
  [[patch('CohortMethod',{covariateWindows:{endDays:-90}})], 'Short-term'],
  [[patch('SCCS',{analyses:[]})], 'Invalid operation'],
  [[patch('PLP',{testFraction:1})], 'Invalid operation'],
  [[patch('PLP',{modelType:'anything'})], 'Invalid operation'],
  [[patch('PLP',{})], 'Invalid operation'],
  [[patch('PLPValidation',{validationDesigns:[{plpModelPath:'/secret'}]})], 'Invalid operation'],
  [[patch('TreatmentPatterns',{cohortRoles:[{cohortId:44,type:'exit'}]})], 'Unknown cohort'],
  [[patch('EvidenceSynthesis',{alpha:0.05})], 'No changes'],
] as const)('rejects a bad batch without partial edits %#', (actions, error) => {
  const before = design();
  const saved = JSON.stringify(before);
  expect(() => prepare(before,actions)).toThrow(error);
  expect(JSON.stringify(before)).toBe(saved);
});

it('does not accept arbitrary object fields or leak malformed WebAPI expressions', () => {
  const before = design();
  const key = JSON.parse('{"op":"setMetadata","studyName":"changed","__proto__":{"admin":true}}');
  expect(() => prepare(before,[key])).toThrow('Invalid operation');
  expect(() => prepare(before,Array(51).fill(key))).toThrow('Invalid operation batch');
  expect(() => prepare(before,[additions[0]],[{...rows[0],cohortDefinition:'secret-expression'}]))
    .toThrow(/^Invalid cohort definition$/);
  expect(() => prepare(before,[patch('PLPValidation',{validationDesigns:[{
    targetId:10,outcomeId:30,recalibrate:'none',runCovariateSummary:false,
  }]})])).toThrow('existing validation designs');
  expect(() => prepare(before,[patch('EvidenceSynthesis',{analyses:[{
    description:'Test',analysisType:'Bayesian',sourceMethod:'SelfControlledCaseSeries',
    likelihoodApproximation:'normal',controlType:'outcome',alpha:0.05,evidenceSynthesisAnalysisId:1,
    chainLength:5,burnIn:10,
  }]})])).toThrow('Burn-in');
});

it('keeps concept metadata and rejects removal of a referenced cohort', () => {
  const store = useStrategusStore();
  store.restore(design());
  const control = {cohortId:401,cohortName:'Old',outcomeConceptId:500};
  store.negativeControls = [{...control,vocabularyId:'SNOMED'}];
  const before = store.snapshot();
  const {after} = prepare(before,[{op:'setNegativeControls',negativeControls:[{...control,cohortName:'New'}]}]);
  expect(after.negativeControls).toEqual([{...control,cohortName:'New',vocabularyId:'SNOMED'}]);
  store.cohortSubsetDefinitions = [{id:1001,name:'Age',operators:[{type:'CohortSubsetOperator',cohortIds:[40]}]}];
  expect(() => prepare(store.snapshot(),[{op:'removeItem',kind:'cohort',cohortId:40}])).toThrow('Unknown cohort');
  store.plpValidationSettings.validationDesigns = [{
    plpModelPath:'/local/model', targetId:10, outcomeId:30, recalibrate:'none', runCovariateSummary:false,
  }];
  expect(() => prepare(store.snapshot(),[{op:'setCohortRole',cohortId:10,role:'Comparator'}])).toThrow('must have role Target');
});

it('keeps a configured clean window when reassigning an existing outcome role', () => {
  const before = design();
  const next = prepare(before, [
    {op:'setOutcomes', outcomes:[{cohortId:30,cleanWindow:12}]},
    {op:'setCohortRole', cohortId:30, role:'Outcome'},
  ]);
  expect(next.after.outcomes).toEqual([{cohortId:30,cleanWindow:12}]);
  expect(before.outcomes).toEqual([{cohortId:30,cleanWindow:365}]);
});
