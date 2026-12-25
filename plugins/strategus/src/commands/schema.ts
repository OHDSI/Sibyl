import { z } from 'zod';
import { ALL_MODULE_KEYS, STUDY_TYPE_PRESETS, type ModuleKey } from '../services/StudyTypePresets';
import { createDefaultCovariateFeatures, DEFAULT_TEMPORAL_COVARIATE_FEATURES } from '../services/DefaultsFactory';

const flag = z.boolean();
const count = z.int().min(0).max(2147483647);
const id = count.min(1);
const days = z.int().min(-1000000).max(1000000);
const probability = z.number().min(0).max(1);
const fraction = probability.gt(0).lt(1);
const name = z.string().trim().min(1).max(250);
const description = z.string().max(4000);
const date = z.iso.date().nullable();
const list = <T extends z.ZodType>(item: T) => z.array(item).max(250);
const ids = list(id);
const role = z.enum(['Target', 'Comparator', 'Outcome', 'Indication']);
const anchor = z.enum(['cohort start', 'cohort end']);
const risk = { riskWindowStart: days, startAnchor: anchor, riskWindowEnd: days, endAnchor: anchor };
const era = z.enum(['era start', 'era end']);
const treatments = z.enum(['First', 'Changes', 'All']);

// Only expose editor-controlled settings. Raw R attributes, model paths, custom
// functions and imported provenance are deliberately absent from this surface.
function patch<T extends z.ZodRawShape>(fields: T) {
  return z.strictObject(fields).partial().refine(v => Object.keys(v).length > 0, 'Provide at least one setting');
}
function features(defaults: Record<string, boolean>) {
  return patch(Object.fromEntries(Object.keys(defaults).map(k => [k, flag])));
}
const method = z.strictObject({
  analysisId: id, description, psAdjustmentMethod: z.enum(['matching', 'stratification', 'iptw', 'trimming', 'none']),
  psMatchMaxRatio: id, psStrataCount: id, iptwTruncationFraction: probability,
  outcomeModelType: z.enum(['cox', 'logistic', 'poisson']), useCleanWindowForPriorOutcomeLookback: flag,
  ...risk, minDaysAtRisk: count, priorOutcomeLookback: count,
});
const sccs = z.strictObject({
  analysisId: id, description, naivePeriod: count, calendarTimeKnots: count, seasonalityKnots: count,
  includeAgeEffect: flag, includeSeasonality: flag, includeCalendarTime: flag,
  eraWindows: list(z.strictObject({
    label: name, start: days, end: days, startAnchor: era, endAnchor: era,
    exposureOfInterest: flag, profileLikelihood: flag,
  })).min(1),
});
const synthesis = z.strictObject({
  evidenceSynthesisAnalysisId: id, description, analysisType: z.enum(['FixedEffects', 'RandomEffects', 'Bayesian']),
  sourceMethod: z.enum(['CohortMethod', 'SelfControlledCaseSeries']), likelihoodApproximation: z.enum(['adaptive grid', 'normal']),
  controlType: z.enum(['outcome', 'exposure']), alpha: fraction, chainLength: id.optional(), burnIn: count.optional(),
  subSampleFrequency: id.optional(), priorSd: z.array(z.number().nonnegative()).length(2).optional(),
  robust: flag.optional(), df: id.optional(), seed: count.optional(),
});
const settings = {
  CohortDiagnostics: patch({
    runInclusionStatistics: flag, runIncludedSourceConcepts: flag, runOrphanConcepts: flag, runTimeSeries: flag,
    runVisitContext: flag, runBreakdownIndexEvents: flag, runIncidenceRate: flag, runCohortRelationship: flag,
    runTemporalCohortCharacterization: flag, minCharacterizationMean: probability, irWashoutPeriod: count,
    temporalStartDays: list(days).min(1), temporalEndDays: list(days).min(1), cohortIds: ids,
    temporalCovariateFeatures: features(DEFAULT_TEMPORAL_COVARIATE_FEATURES),
  }),
  Characterization: patch({
    includeTimeToEvent: flag, includeDechallengeRechallenge: flag, includeTargetBaseline: flag,
    includeRiskFactors: flag, includeCaseSeries: flag, minCharacterizationMean: probability, minPriorObservation: count,
    dechallengeStopInterval: count, dechallengeEvaluationWindow: count, casePreTargetDuration: count, casePostOutcomeDuration: count,
  }),
  CohortIncidence: patch({ byAge: flag, byGender: flag, byYear: flag, ageBreaks: list(count.max(150)).min(2) }),
  CohortMethod: patch({
    analyses: list(method).min(1), maxCohortSizeForFitting: id, maxCovBalanceCohortSize: id,
    restrictToCommonPeriod: flag, firstExposureOnly: flag, useEmpiricalCalibration: flag,
    includedCovariateConceptIds: ids, customCovariateGroupName: name, addDescendantsToInclude: flag,
    covariateFeatures: features(createDefaultCovariateFeatures()),
    covariateWindows: patch({ longTermStartDays: days, shortTermStartDays: days, endDays: days }),
  }),
  SCCS: patch({ analyses: list(sccs).min(1), maxCasesPerOutcome: id, useEmpiricalCalibration: flag }),
  PLP: patch({
    modelType: z.enum(['lassoLogisticRegression', 'gradientBoosting', 'randomForest', 'adaBoost', 'decisionTree', 'mlp']),
    useDemographicsGender: flag, useDemographicsAgeGroup: flag, useConditionGroupEraLongTerm: flag,
    useDrugGroupEraLongTerm: flag, useVisitConceptCountLongTerm: flag, useProcedureGroupEraLongTerm: flag,
    useMeasurementValueLongTerm: flag, useObservationEraLongTerm: flag, maxSampleSize: id, testFraction: fraction,
    nfold: id.min(2), minFraction: probability, normalize: flag, removeRedundancy: flag,
    removeSubjectsWithPriorOutcome: flag, requireTimeAtRisk: flag, washoutPeriod: count, priorOutcomeLookback: count,
    samplingStrategy: z.enum(['none', 'underSample', 'overSample']), samplingNumberOutcomesToSampleTo: id,
    splitType: z.enum(['time', 'subject', 'stratified']), runCalibration: flag, calibrationBins: id,
    runFeatureEngineering: flag, runSampleData: flag, runPreprocessData: flag, runModelDevelopment: flag,
    runCovariateSummary: flag, skipDiagnostics: flag,
  }),
  PLPValidation: patch({
    validationDesigns: list(z.strictObject({
      targetId: id, outcomeId: id, recalibrate: z.enum(['weakRecalibration', 'none']), runCovariateSummary: flag,
    })).min(1).describe('Edit existing designs in their original order. Model paths are preserved.'),
  }),
  TreatmentPatterns: patch({
    cohortRoles: list(z.strictObject({ cohortId: id, type: z.enum(['target', 'event', 'exit']) })),
    maxPathLength: id, combinationWindow: count, eraCollapseSize: count, minEraDuration: count,
    minPostCombinationDuration: count, filterTreatments: treatments, minCellCount: id, ageWindow: id,
    stratify: flag, concatTargets: flag, includeTreatments: treatments, indexDateOffset: days,
    censorType: z.enum(['minCellCount', 'remove', 'mean']),
  }),
  EvidenceSynthesis: patch({
    analyses: list(synthesis).min(1), mdrrThreshold: z.number().nonnegative(), easeThreshold: z.number().nonnegative(),
    i2Threshold: probability, tauThreshold: z.number().nonnegative(), alpha: fraction,
  }),
} satisfies Record<ModuleKey, z.ZodType>;

const comparison = z.strictObject({
  targetId: id, comparatorId: id, indicationId: id.nullable().default(null),
  genderConceptIds: ids.default([]), excludedCovariateConceptIds: ids.default([]),
  minAge: count.max(150).nullable().default(null), maxAge: count.max(150).nullable().default(null),
});
const metadata = z.strictObject({
  op: z.literal('setMetadata'), studyName: name.optional(), description: description.optional(),
  studyStartDate: date.optional(), studyEndDate: date.optional(),
});
const designOperations = [
  metadata,
  z.strictObject({ op: z.literal('setStudyType'), studyType: z.enum(STUDY_TYPE_PRESETS.map(p => p.id)) }),
  z.strictObject({ op: z.literal('setModule'), module: z.enum(ALL_MODULE_KEYS), enabled: flag }),
  z.strictObject({ op: z.literal('addCohort'), cohortId: id, role }),
  z.strictObject({ op: z.literal('setCohortRole'), cohortId: id, role }),
  z.strictObject({ op: z.literal('removeItem'), kind: z.enum(['cohort', 'outcome', 'negativeControl']), cohortId: id }),
  z.strictObject({ op: z.literal('setComparisons'), comparisons: list(comparison) }),
  z.strictObject({ op: z.literal('setOutcomes'), outcomes: list(z.strictObject({ cohortId: id, cleanWindow: count })) }),
  z.strictObject({ op: z.literal('setTimeAtRisk'), module: z.enum(['CohortIncidence', 'SCCS', 'PLP']).optional(),
    windows: list(z.strictObject({ label: name, ...risk })).min(1) }),
  z.strictObject({ op: z.literal('setNegativeControls'), ncDetectOnDescendants: flag.optional(),
    ncOccurrenceType: z.enum(['first', 'all']).optional(),
    negativeControls: list(z.strictObject({ cohortId: id, cohortName: name, outcomeConceptId: id })) }),
] as const;
export const operations = z.array(z.union([
  ...designOperations,
  ...ALL_MODULE_KEYS.map(module => z.strictObject({
    op: z.literal('setModuleSettings'), module: z.literal(module), settings: settings[module],
  })),
])).min(1).max(50);

export type Operation = z.output<typeof operations>[number];
function json(schema: z.ZodType) {
  return z.toJSONSchema(schema, { io: 'input', target: 'draft-7' });
}
// Keep the tool listing compact. The selected module schema is discoverable
// on demand, and the full discriminated union above validates every call.
export const operationsSchema = json(z.array(z.union([
  ...designOperations,
  z.strictObject({ op: z.literal('setModuleSettings'), module: z.enum(ALL_MODULE_KEYS),
    settings: z.looseObject({}).describe('Call sibyl_get_module_schema for exact fields') }),
])).min(1).max(50));
export const moduleSchemas = Object.fromEntries(ALL_MODULE_KEYS.map(key =>
  [key, { ...json(settings[key]), minProperties: 1 }]));
