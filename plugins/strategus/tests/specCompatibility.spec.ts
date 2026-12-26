import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type {
  AnalysisSpecification, CohortDefinitionSharedResources, ModuleName, ModuleSpecification,
} from '../src/models/AnalysisSpec';
import { deserializeSpec } from '../src/services/SpecDeserializer';
import { serializeSpec } from '../src/services/SpecSerializer';
import { useStrategusStore } from '../src/store/useStrategusStore';
import { useValidation } from '../src/store/validation';

beforeEach(() => setActivePinia(createPinia()));

function analysis(module: ModuleName, settings: Record<string, unknown>): ModuleSpecification {
  return { module, settings, attr_class: [module + 'Specifications', 'ModuleSpecifications'] };
}

function design(...moduleSpecifications: ModuleSpecification[]): AnalysisSpecification {
  return {
    attr_class: 'AnalysisSpecifications',
    sharedResources: [{
      cohortDefinitions: [11, 22, 33].map(cohortId => ({
        cohortId, cohortName: 'Cohort ' + cohortId, cohortDefinition: '{}',
      })),
      attr_class: ['CohortDefinitionSharedResources', 'SharedResources'],
    }],
    moduleSpecifications,
  };
}

function load(spec: AnalysisSpecification) {
  const store = useStrategusStore();
  deserializeSpec(spec, store);
  return store;
}

function exported(module: ModuleName) {
  const spec = serializeSpec(useStrategusStore());
  return spec.moduleSpecifications.find(entry => entry.module === module)!.settings;
}

describe('cohort subset definitions', () => {
  it('separates comparison restrictions from user subsets in mixed object and JSON input', () => {
    const spec = design(analysis('CohortMethodModule', {
      targetComparatorOutcomesList: [{ targetId: 11001, comparatorId: 22001 }],
    }));
    const resource = spec.sharedResources[0] as CohortDefinitionSharedResources;
    resource.subsetDefs = [
      '{broken',
      { name: 'No definition ID' },
      { definitionId: 1, subsetOperators: [
        { subsetType: 'DemographicSubsetOperator', gender: [8532], ageMin: 18 },
      ] },
      JSON.stringify({
        definitionId: 1000, name: 'Incident adults', subsetOperators: [
          { attr_class: ['LimitSubsetOperator'], priorTime: 365, followUpTime: 0, limitTo: 'first',
            calendarStartDate: '20230101', calendarEndDate: '20231231' },
          { attr_class: ['DemographicSubsetOperator'], ageMin: 18, ageMax: 64, gender: [8507, 8532] },
          { attr_class: ['CohortSubsetOperator'], cohortIds: [33], negate: true },
        ],
      }),
      { definitionId: 1001 },
    ];
    resource.cohortSubsets = [
      { cohortId: 11001, subsetId: 1, targetCohortId: 11 },
      { cohortId: 22001, subsetId: 1, targetCohortId: 22 },
      { cohortId: 12000, subsetId: 1000, targetCohortId: 11 },
      { cohortId: 12000, subsetId: 1000, targetCohortId: 11 },
      { cohortId: 12001, subsetId: 1001, targetCohortId: 11 },
    ];

    const store = load(spec);
    expect(store.comparisons).toMatchObject([
      { targetId: 11, comparatorId: 22, genderConceptIds: [8532], minAge: 18 },
    ]);
    const expected = [
      { id: 1000, name: 'Incident adults', operators: [
        { type: 'LimitSubsetOperator', priorTime: 365, followUpTime: 0, limitTo: 'first',
          calendarStartDate: '20230101', calendarEndDate: '20231231' },
        { type: 'DemographicSubsetOperator', ageMin: 18, ageMax: 64, gender: [8507, 8532] },
        { type: 'CohortSubsetOperator', cohortIds: [33], negate: true },
      ] },
      { id: 1001, name: 'Subset 1001', operators: [] },
    ];
    expect(store.cohortSubsetDefinitions).toEqual(expected);
    expect(store.cohortSubsetAssignments).toEqual([{ cohortId: 11, subsetIds: [1000, 1001] }]);

    // A repeated selection must not create duplicate cohort/subset pairs on export.
    store.cohortSubsetAssignments[0].subsetIds.push(1000);
    const output = serializeSpec(store);
    const saved = output.sharedResources[0] as CohortDefinitionSharedResources;
    expect(saved.subsetDefs?.every(def => typeof def === 'string')).toBe(true);
    expect(saved.cohortSubsets?.filter(row => row.subsetId === 1000)).toHaveLength(1);
    expect(load(output).cohortSubsetDefinitions).toEqual(expected);
  });

  it('does not invent missing limits or demographics for sparse operators', () => {
    const spec = design();
    const resource = spec.sharedResources[0] as CohortDefinitionSharedResources;
    resource.subsetDefs = [
      { definitionId: 1 },
      { definitionId: 1000, subsetOperators: [
        { attr_class: ['LimitSubsetOperator'] },
        { attr_class: ['DemographicSubsetOperator'] },
        { cohortIds: [22] },
      ] },
    ];
    const store = load(spec);
    expect(store.cohortSubsetDefinitions[0].operators).toEqual([
      { type: 'LimitSubsetOperator' },
      { type: 'DemographicSubsetOperator' },
      { type: 'CohortSubsetOperator', cohortIds: [22], negate: false },
    ]);
    const saved = serializeSpec(store).sharedResources[0] as CohortDefinitionSharedResources;
    const [limit, demographic] = JSON.parse(String(saved.subsetDefs![0])).subsetOperators;
    expect(limit).not.toHaveProperty('priorTime');
    expect(demographic).not.toHaveProperty('gender');
  });
});

describe('incidence and comparative analyses', () => {
  it('normalizes scalar analysis references and defaults missing risk-window boundaries', () => {
    const store = load(design(analysis('CohortIncidenceModule', {
      irDesign: {
        studyWindow: { startDate: '', endDate: '20240229' },
        outcomeDefs: [
          { cohortId: 22, cleanWindow: 0, name: 'Recurring events' },
          { cohortId: 22, cleanWindow: 90 }, { cohortId: 33 }, { name: 'Missing ID' },
        ],
        timeAtRiskDefs: [{ id: 1 }, { id: 2, start: { offset: -7 }, end: { offset: 30 } }],
        analysisList: [{ targets: 11, outcomes: [1, 2], tars: 2 }],
      },
    })));
    expect(store.outcomes).toEqual([
      { cohortId: 22, cleanWindow: 0, outcomeName: 'Recurring events' },
      { cohortId: 33, cleanWindow: 9999 },
    ]);
    expect(store.studyStartDate).toBeNull();
    expect(store.studyEndDate).toBe('2024-02-29');
    expect(store.cohortIncidenceTars).toEqual([
      { label: 'TAR 1', startAnchor: 'cohort start', endAnchor: 'cohort end', riskWindowStart: 0, riskWindowEnd: 0 },
      { label: 'TAR 2', startAnchor: 'cohort start', endAnchor: 'cohort end', riskWindowStart: -7, riskWindowEnd: 30 },
    ]);
    expect(exported('CohortIncidenceModule').irDesign).toMatchObject({
      analysisList: [{ targets: [11], outcomes: [1, 2], tars: [2] }],
      outcomeDefs: [{ id: 1, cohortId: 22, cleanWindow: 0 }, { id: 2, cohortId: 33, cleanWindow: 9999 }],
    });
  });

  it('enriches comparative outcomes with incidence names while retaining their lookback', () => {
    const store = load(design(
      analysis('CohortMethodModule', {
        targetComparatorOutcomesList: [{ targetId: 11, comparatorId: 22, outcomes: [
          { outcomeId: 33, priorOutcomeLookback: 180 }, { outcomeId: 99, trueEffectSize: 1 },
        ] }],
        cmAnalysisList: [],
      }),
      analysis('CohortIncidenceModule', { irDesign: { outcomeDefs: [
        { cohortId: 33, name: 'First event', cleanWindow: 2 }, { cohortId: 99, name: 'Control' },
      ] } }),
    ));
    expect(store.outcomes).toEqual([{ cohortId: 33, cleanWindow: 180, outcomeName: 'First event' }]);
    expect(store.cohorts.map(c => c.role)).toEqual(['Target', 'Comparator', 'Outcome']);
    expect(useValidation().moduleStatus('cohortMethod').status).toBe('valid');
  });

  it('preserves adjustment methods, their parameters and outcome models for distinct analyses', () => {
    const store = load(design(analysis('CohortMethodModule', {
      cmAnalysisList: [
        { matchOnPsArgs: {}, getDbCohortMethodDataArgs: {} },
        { stratifyByPsArgs: { numberOfStrata: 8 }, fitOutcomeModelArgs: { modelType: 'logistic' } },
        { stratifyByPsArgs: {} },
        { truncateIptwArgs: { upperLimit: 0.975 }, fitOutcomeModelArgs: { modelType: 'poisson' } },
        { truncateIptwArgs: {} },
        { trimByPsArgs: {}, description: 'Trimmed, On treatment' },
        { fitOutcomeModelArgs: { modelType: 'unsupported' } },
      ],
    })));
    expect(store.cohortMethodSettings.analyses).toMatchObject([
      { psAdjustmentMethod: 'matching', psMatchMaxRatio: 1, useCleanWindowForPriorOutcomeLookback: false },
      { psAdjustmentMethod: 'stratification', psStrataCount: 8, outcomeModelType: 'logistic' },
      { psAdjustmentMethod: 'stratification', psStrataCount: 5 },
      { psAdjustmentMethod: 'iptw', iptwTruncationFraction: 0.975, outcomeModelType: 'poisson' },
      { psAdjustmentMethod: 'iptw', iptwTruncationFraction: 0.99 },
      { psAdjustmentMethod: 'trimming', description: 'Trimmed' },
      { psAdjustmentMethod: 'none', outcomeModelType: 'cox' },
    ]);
    expect(exported('CohortMethodModule').cmAnalysisList).toMatchObject([
      { matchOnPsArgs: { maxRatio: 1 } },
      { stratifyByPsArgs: { numberOfStrata: 8 } },
      { stratifyByPsArgs: { numberOfStrata: 5 } },
      { truncateIptwArgs: { upperLimit: 0.975, lowerLimit: expect.closeTo(0.025) } },
      { truncateIptwArgs: { upperLimit: 0.99 } },
      { trimByPsArgs: {} },
      { matchOnPsArgs: null, stratifyByPsArgs: null, truncateIptwArgs: null, trimByPsArgs: null },
    ]);
  });
});

describe('legacy module settings', () => {
  it('converts flat characterization switches and preserves zero day intervals', () => {
    const store = load(design(analysis('CharacterizationModule', {
      includeTimeToEvent: false, includeDechallengeRechallenge: true, includeTargetBaseline: true,
      includeCaseSeries: false, includeRiskFactors: false, minPriorObservation: 0,
      casePreTargetDuration: 28, casePostOutcomeDuration: 90, dechallengeStopInterval: 0,
      dechallengeEvaluationWindow: 15,
    })));
    expect(store.characterizationSettings).toMatchObject({
      includeTimeToEvent: false, minPriorObservation: 0, dechallengeStopInterval: 0,
    });
    const output = exported('CharacterizationModule').analysis;
    expect(output).not.toHaveProperty('timeToEventSettings');
    expect(output).toMatchObject({
      aggregateCovariateSettings: [{ minPriorObservation: 0, casePreTargetDuration: 28, casePostOutcomeDuration: 90 }],
      dechallengeRechallengeSettings: [{ dechallengeStopInterval: 0, dechallengeEvaluationWindow: 15 }],
    });
  });

  it.each([
    { sampleSettings: { type: 'underSample', numberOutcomesToSampleTo: 300 }, strategy: 'underSample' },
    { sampleSettings: [{ type: 'overSample', numberOutcomesToSampleTo: 300 }], strategy: 'overSample' },
  ])('imports $strategy and exports sampling in the canonical array form', ({ sampleSettings, strategy }) => {
    const store = load(design(analysis('PatientLevelPredictionModule', {
      modelDesignList: [{
        targetId: 11, outcomeId: 33, sampleSettings,
        covariateSettings: { useDemographicsGender: false, useDemographicsAgeGroup: true, DemographicsAgeGroup: false },
      }],
    })));
    expect(store.plpSettings).toMatchObject({
      samplingStrategy: strategy, samplingNumberOutcomesToSampleTo: 300,
      useDemographicsGender: false, useDemographicsAgeGroup: false,
    });
    const designs = exported('PatientLevelPredictionModule').modelDesignList;
    expect(designs).toEqual(expect.arrayContaining([expect.objectContaining({
      targetId: 11, outcomeId: 33,
      sampleSettings: [expect.objectContaining({ type: strategy, numberOutcomesToSampleTo: 300 })],
    })]));
  });

  it('clears stale PLP settings on a second import with no model design', () => {
    const store = load(design(analysis('PatientLevelPredictionModule', {
      modelDesignList: [{ targetId: 11, outcomeId: 22, sampleSettings: { type: 'overSample' } }],
    })));
    expect(store.plpSettings.samplingStrategy).toBe('overSample');
    deserializeSpec(design(analysis('PatientLevelPredictionModule', { modelDesignList: [] })), store);
    expect(store.plpSettings.samplingStrategy).toBe('none');
    expect(store.outcomes).toEqual([]);
    expect(useValidation().moduleStatus('plp').status).toBe('warning');
  });

  it('keeps partial validation designs independent of the adjacent configured design', () => {
    const store = load(design(analysis('PatientLevelPredictionValidationModule', {
      validationList: [
        { plpModelList: ['model.zip'], targetId: 11, outcomeId: 33, recalibrate: 'weakRecalibration', runCovariateSummary: true },
        { plpModelList: [] },
      ],
    })));
    expect(store.plpValidationSettings.validationDesigns).toEqual([
      { plpModelPath: 'model.zip', targetId: 11, outcomeId: 33, recalibrate: 'weakRecalibration', runCovariateSummary: true },
      { plpModelPath: '', targetId: null, outcomeId: null, recalibrate: 'none', runCovariateSummary: false },
    ]);
    deserializeSpec(design(analysis('PatientLevelPredictionValidationModule', {})), store);
    expect(useValidation().moduleStatus('plpValidation').status).toBe('warning');
  });

  it('supplies missing source defaults for older synthesis designs and retains the chosen method', () => {
    const store = load(design(analysis('EvidenceSynthesisModule', {
      evidenceSynthesisAnalysisList: [{
        evidenceSynthesisAnalysisId: 4, evidenceSynthesisDescription: 'Primary',
        attr_class: ['FixedEffectsMetaAnalysis'], controlType: 'outcome',
      }],
    })));
    expect(store.evidenceSynthesisSettings.analyses).toMatchObject([{
      analysisType: 'FixedEffects', sourceMethod: 'CohortMethod', likelihoodApproximation: 'normal', alpha: 0.05,
    }]);
    expect(useValidation().statusFor('evidenceSynthesis').status).toBe('valid');
  });
});

it('leaves the current design untouched if validation or a late parser fails', () => {
  const store = useStrategusStore();
  store.studyName = 'Draft';
  store.activePanel = 'study';
  const previous = store.snapshot();
  const bad = design(analysis('CohortGeneratorModule', {}));
  Object.assign(bad.sharedResources[0], {cohortDefinitions: 'invalid'});
  for (const value of [{}, bad, {...bad, moduleSpecifications:[{module:'__proto__'}]}, {...bad, sharedResources:[{}]}]) {
    expect(() => deserializeSpec(value as AnalysisSpecification, store)).toThrow();
    expect(store.snapshot()).toEqual(previous);
    expect(store.activePanel).toBe('study');
  }
});

it('preserves custom modules, provenance, source order and explicit false on a detached import', () => {
  const custom = analysis('CustomModule' as ModuleName, {opaque: false});
  const generator = {...analysis('CohortGeneratorModule', {generateStats: false}), version:'2'};
  const original = {...design(custom, generator), provenance: {source:'registry'}};
  const store = load(original);
  custom.settings.opaque = true;
  store.enabledModules.CohortDiagnostics = true;
  const result = serializeSpec(store);
  expect(result).toMatchObject({provenance:{source:'registry'}});
  expect(result.moduleSpecifications.map(m => m.module)).toEqual(['CustomModule','CohortGeneratorModule','CohortDiagnosticsModule']);
  expect(result.moduleSpecifications[0].settings).toEqual({opaque:false});
  expect(result.moduleSpecifications[1]).toEqual(generator);
});
