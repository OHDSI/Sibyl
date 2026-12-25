import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import { expect, it } from 'vitest';
import type { AnalysisSpecification } from '../src/models/AnalysisSpec';
import { createDefaultSccsAnalysis } from '../src/services/DefaultsFactory';
import { deserializeSpec } from '../src/services/SpecDeserializer';
import { serializeSpec } from '../src/services/SpecSerializer';
import { useStrategusStore } from '../src/store/useStrategusStore';

function fixture(name: string): AnalysisSpecification {
  return JSON.parse(readFileSync(join(__dirname, 'fixtures', name + '.json'), 'utf8'));
}

function open(spec: AnalysisSpecification) {
  setActivePinia(createPinia());
  const store = useStrategusStore();
  deserializeSpec(spec, store);
  return store;
}

function intervals(spec: AnalysisSpecification) {
  const module = spec.moduleSpecifications.find(m => m.module === 'SelfControlledCaseSeriesModule')!;
  const analyses = module.settings.sccsAnalysisList as Array<{
    createIntervalDataArgs: {
      calendarTimeCovariateSettings: Record<string, unknown>;
      seasonalityCovariateSettings?: Record<string, unknown>;
      ageCovariateSettings?: Record<string, unknown>;
      eraCovariateSettings: Array<Record<string, unknown>>;
      minCasesForTimeCovariates: number;
      eventDependentObservation: boolean;
    };
  }>;
  return analyses.map(a => a.createIntervalDataArgs);
}

it.each(['mtx-sample', 'anti-vegf-kidney', 'tutorial-strategus-study'])(
  'keeps imported SCCS interval options unchanged through a description edit in %s',
  name => {
    const spec = fixture(name);
    const expected = structuredClone(intervals(spec));
    const store = open(spec);
    store.sccsSettings.analyses[0].description = 'Revised protocol';
    const exported = serializeSpec(store);
    expect(intervals(exported)).toEqual(expected);
    expect(open(exported).sccsSettings.analyses[0].description).toBe('Revised protocol');
  },
);

it('applies knot and window edits without replacing imported settings or mutating the source', () => {
  const spec = fixture('tutorial-strategus-study');
  const original = intervals(spec);
  const store = open(spec);
  const analysis = store.sccsSettings.analyses[0];
  analysis.calendarTimeKnots = 7;
  analysis.seasonalityKnots = 3;
  analysis.eraWindows[0].start = -60;
  const expected = structuredClone(original);
  expected[0].calendarTimeCovariateSettings.calendarTimeKnots = 7;
  expected[0].seasonalityCovariateSettings!.seasonKnots = 3;
  expected[0].eraCovariateSettings[0].start = -60;
  expect(intervals(serializeSpec(store))).toEqual(expected);
  expect(store.moduleRawSettings.SelfControlledCaseSeriesModule)
    .toEqual(spec.moduleSpecifications.find(m => m.module === 'SelfControlledCaseSeriesModule')!.settings);
});

it('does not reactivate disabled time effects after export and re-import', () => {
  const spec = fixture('tutorial-strategus-study');
  intervals(spec)[0].ageCovariateSettings = { ageKnots: 9, computeConfidenceIntervals: true };
  const store = open(spec);
  const analysis = store.sccsSettings.analyses[0];
  expect(analysis.includeAgeEffect).toBe(true);
  analysis.includeAgeEffect = analysis.includeCalendarTime = analysis.includeSeasonality = false;
  const exported = serializeSpec(store);
  const [first, second] = intervals(exported);
  expect(first).not.toHaveProperty('ageCovariateSettings');
  expect(first).not.toHaveProperty('calendarTimeCovariateSettings');
  expect(first).not.toHaveProperty('seasonalityCovariateSettings');
  expect(second).toEqual(intervals(spec)[1]);
  expect(open(exported).sccsSettings.analyses[0]).toMatchObject({
    includeAgeEffect: false, includeCalendarTime: false, includeSeasonality: false,
  });
});

it('keeps interval settings with the surviving analysis and uses defaults for replacements', () => {
  const spec = fixture('tutorial-strategus-study');
  const [first, second] = intervals(spec);
  second.minCasesForTimeCovariates = 12000;
  second.eventDependentObservation = true;
  second.ageCovariateSettings = { ageKnots: 9, computeConfidenceIntervals: true };
  const store = open(spec);
  store.sccsSettings.analyses.reverse();
  expect(intervals(serializeSpec(store))).toEqual([second, first]);
  store.sccsSettings.analyses.pop();
  store.restore(store.snapshot());
  expect(intervals(serializeSpec(store))).toEqual([second]);
  const fresh = createDefaultSccsAnalysis(1);
  fresh.calendarTimeKnots = 8;
  store.sccsSettings.analyses = [fresh];
  expect(intervals(serializeSpec(store))[0]).toMatchObject({
    minCasesForTimeCovariates: 100000, eventDependentObservation: false,
    calendarTimeCovariateSettings: { calendarTimeKnots: 8, allowRegularization: false, computeConfidenceIntervals: true },
  });
});

it('retains settings for snapshots saved before original positions were recorded', () => {
  const spec = fixture('mtx-sample');
  const store = open(spec);
  delete store.sccsSettings.analyses[0].importedIndex;
  store.restore(store.snapshot());
  expect(intervals(serializeSpec(store))).toEqual(intervals(spec));
});

it('writes edits back to the wrapped legacy list and preserves the remaining era metadata', () => {
  const store = open(fixture('strategus-template-full'));
  const analysis = store.sccsSettings.analyses[0];
  analysis.eraWindows.shift();
  analysis.eraWindows[0].start = 4;
  analysis.includeSeasonality = false;
  const output = serializeSpec(store);
  expect(intervals(output)[0].eraCovariateSettings).toMatchObject([
    { start: 4, preExposure: false, label: 'Main', excludeEraIds: null },
  ]);
  const settings = output.moduleSpecifications.find(m => m.module === 'SelfControlledCaseSeriesModule')!.settings;
  const analysisList = [{
    getDbSccsDataArgs: { customCovariateIds: null },
    fitSccsModelArgs: { profileBounds: null },
  }];
  expect(settings.sccsAnalysisList).toMatchObject(analysisList);
  expect(settings.sccsAnalysesSpecifications).toMatchObject({ sccsAnalysisList: analysisList });
  const reloaded = open(output).sccsSettings.analyses[0];
  expect(reloaded.includeSeasonality).toBe(false);
  expect(reloaded.eraWindows).toMatchObject([{ start: 4, label: 'Main' }]);
});
