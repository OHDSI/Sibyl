import Plp from '../src/views/modules/PlpPanel.vue';
import PlpValidation from '../src/views/modules/PlpValidationPanel.vue';
import { expect, it } from 'vitest';
import { nextTick } from 'vue';
import CohortMethod from '../src/views/modules/CohortMethodPanel.vue';
import EvidenceSynthesis from '../src/views/modules/EvidenceSynthesisPanel.vue';
import TreatmentPatterns from '../src/views/modules/TreatmentPatternsPanel.vue';
import CohortDiagnostics from '../src/views/modules/CohortDiagnosticsPanel.vue';
import Sccs from '../src/views/modules/SccsPanel.vue';
import { choose, clickAction, dialog, inputValue, render, root, seedCohorts, setNumbers, store } from './panelFixture';

it('saves Bayesian parameters only for Bayesian analyses', async () => {
  store.enabledModules.EvidenceSynthesis = false;
  store.evidenceSynthesisSettings.analyses = [];
  await render(EvidenceSynthesis);
  await clickAction(root, 'Enable Module');
  expect(store.enabledModules.EvidenceSynthesis).toBe(true);
  await clickAction(root, 'Add Analysis');
  const panel = dialog();
  await choose(panel, 0, 'Bayesian');
  await choose(panel, 1, 'Self-Controlled Case Series');
  await choose(panel, 2, 'Normal');
  await choose(panel, 3, 'Exposure');
  await setNumbers(panel, [0.02, 50000, 5000, 20, 42, 7]);
  panel.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
  await clickAction(panel, 'Add');
  const analyses = store.evidenceSynthesisSettings.analyses;
  expect(analyses[0]).toMatchObject({
    analysisType: 'Bayesian', sourceMethod: 'SelfControlledCaseSeries',
    likelihoodApproximation: 'normal', controlType: 'exposure', alpha: 0.02,
    chainLength: 50000, burnIn: 5000, subSampleFrequency: 20, seed: 42, df: 7, robust: true,
  });
  await clickAction(root, 'Add Analysis');
  await choose(dialog(), 0, 'Fixed Effects');
  await clickAction(dialog(), 'Add');
  expect(analyses[1]).toMatchObject({ analysisType: 'FixedEffects', evidenceSynthesisAnalysisId: 2 });
  expect(analyses[1]).not.toHaveProperty('chainLength');
}, 20000);

it('persists the population window, model and adjustment-specific settings for each analysis', async () => {
  store.enabledModules.CohortMethod = false;
  store.cohortMethodSettings.analyses = [];
  await render(CohortMethod);
  await clickAction(root, 'Enable Module');
  expect(store.enabledModules.CohortMethod).toBe(true);
  for (const [method, value] of [
    ['PS Matching', 4], ['PS Stratification', 8], ['Inverse Probability of Treatment Weighting (IPTW)', 0.95],
  ] as const) {
    await clickAction(root, 'Add Analysis');
    const panel = dialog();
    await choose(panel, 0, method);
    await setNumbers(panel, [value, 3, 180, 7, 365]);
    await choose(panel, 1, 'Logistic regression');
    await choose(panel, 2, 'Use clean window');
    await choose(panel, 3, 'Cohort end');
    await choose(panel, 4, 'Cohort start');
    await clickAction(panel, 'Save');
  }
  const analyses = store.cohortMethodSettings.analyses;
  expect(analyses).toMatchObject([
    { psAdjustmentMethod: 'matching', psMatchMaxRatio: 4 },
    { psAdjustmentMethod: 'stratification', psStrataCount: 8 },
    { psAdjustmentMethod: 'iptw', iptwTruncationFraction: 0.95 },
  ]);
  for (const analysis of analyses) {
    expect(analysis).toMatchObject({
      outcomeModelType: 'logistic', useCleanWindowForPriorOutcomeLookback: true,
      riskWindowStart: 3, startAnchor: 'cohort end', riskWindowEnd: 180, endAnchor: 'cohort start',
      minDaysAtRisk: 7, priorOutcomeLookback: 365,
    });
  }
}, 20000);

it('keeps all treatment roles editable beyond the default ten-row page', async () => {
  store.enabledModules.TreatmentPatterns = true;
  await render(TreatmentPatterns);
  expect(root.textContent).toContain('No cohorts defined yet');
  store.cohorts = Array.from({ length: 11 }, (_, i) => ({
    cohortId: i + 1, cohortName: 'Group ' + (i + 1), role: 'Target' as const,
    subjectCount: null, cohortDefinition: '',
  }));
  await nextTick();
  expect(root.querySelectorAll('tbody tr')).toHaveLength(11);
  expect(root.querySelector('tbody [aria-label="TP Role for Group 11"]')).not.toBeNull();
  await choose(root, 10, 'event');
  expect(store.treatmentPatternsSettings.cohortRoles).toEqual([
    { cohortId: 11, cohortName: 'Group 11', type: 'event' },
  ]);
});

it('updates and clears a treatment role without changing the other cohort', async () => {
  seedCohorts();
  store.enabledModules.TreatmentPatterns = false;
  const settings = store.treatmentPatternsSettings;
  settings.cohortRoles = [];
  await render(TreatmentPatterns);
  await clickAction(root, 'Enable Module');
  expect(store.enabledModules.TreatmentPatterns).toBe(true);
  await choose(root, 0, 'target');
  await choose(root, 1, 'event');
  await choose(root, 1, 'exit');
  expect(settings.cohortRoles).toEqual([
    { cohortId: 12, cohortName: 'Exposed', type: 'target' },
    { cohortId: 47, cohortName: 'Stroke', type: 'exit' },
  ]);
  await choose(root, 1, '—');
  expect(settings.cohortRoles).toEqual([{ cohortId: 12, cohortName: 'Exposed', type: 'target' }]);
});

it('filters temporal boundaries and limits diagnostics to the selected cohort', async () => {
  seedCohorts();
  store.enabledModules.CohortDiagnostics = false;
  await render(CohortDiagnostics);
  await clickAction(root, 'Enable Module');
  expect(store.enabledModules.CohortDiagnostics).toBe(true);
  await clickAction(root, 'Advanced');
  const fields = root.querySelectorAll<HTMLInputElement>('.v-text-field:not(.v-select) input[type=text]');
  await inputValue(fields[0], '-365, , -30, invalid, 0');
  await inputValue(fields[1], '-31, -1, , 30');
  const settings = store.cohortDiagnosticsSettings;
  expect(settings.temporalStartDays).toEqual([-365, -30, 0]);
  expect(settings.temporalEndDays).toEqual([-31, -1, 30]);
  const features = settings.temporalCovariateFeatures;
  const last = Object.keys(features).at(-1)!;
  const before = features[last];
  Array.from(root.querySelectorAll<HTMLInputElement>('input[type=checkbox]')).at(-1)!.click();
  await nextTick();
  expect(features[last]).toBe(!before);
  await choose(root, 0, 'Stroke');
  expect(settings.cohortIds).toEqual([47]);
});

it('commits changes to the selected SCCS window only on save', async () => {
  store.enabledModules.SCCS = false;
  store.sccsSettings.analyses = [];
  await render(Sccs);
  await clickAction(root, 'Enable Module');
  expect(store.enabledModules.SCCS).toBe(true);
  await clickAction(root, 'Add Analysis');
  await clickAction(dialog(), 'Save');
  const analyses = store.sccsSettings.analyses;
  const before = analyses[0].eraWindows.map(w => ({ ...w }));
  for (const action of ['Cancel', 'Save']) {
    await clickAction(root, 'Edit analysis');
    const row = dialog().querySelector('tbody tr')!;
    await choose(row, 0, 'Era end');
    await choose(row, 1, 'Era start');
    row.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(input => input.click());
    await clickAction(dialog(), action);
    if (action === 'Cancel') expect(analyses[0].eraWindows).toEqual(before);
  }
  expect(analyses[0].eraWindows[0]).toMatchObject({
    startAnchor: 'era end', endAnchor: 'era start',
    exposureOfInterest: !before[0].exposureOfInterest, profileLikelihood: !before[0].profileLikelihood,
  });
  expect(analyses[0].eraWindows.slice(1)).toEqual(before.slice(1));
}, 20000);

it('resets a cancelled validation design and keeps cleared cohort IDs null', async () => {
  store.enabledModules.PLPValidation = false;
  await render(PlpValidation);
  await clickAction(root, 'Enable Module');
  expect(store.enabledModules.PLPValidation).toBe(true);
  await clickAction(root, 'Add Model');
  await inputValue(dialog().querySelector('input')!, 'discard');
  await clickAction(dialog(), 'Cancel');
  await clickAction(root, 'Add Model');
  const panel = dialog();
  expect(panel.querySelector('input')!.value).toBe('');
  await inputValue(panel.querySelector('input')!, 'models/final');
  await setNumbers(panel, [12, 47]);
  for (const input of panel.querySelectorAll<HTMLInputElement>('input[type=number]')) {
    await inputValue(input, '');
  }
  await choose(panel, 0, 'Weak Recalibration');
  await clickAction(panel, 'Add');
  expect(store.plpValidationSettings.validationDesigns).toMatchObject([{
    plpModelPath: 'models/final', targetId: null, outcomeId: null, recalibrate: 'weakRecalibration',
  }]);
});

it('reveals the outcome count only for sampling strategies that use it', async () => {
  store.enabledModules.PLP = false;
  await render(Plp);
  await clickAction(root, 'Enable Module');
  expect(store.enabledModules.PLP).toBe(true);
  await choose(root, 0, 'Random Forest');
  await clickAction(root, 'Advanced');
  await choose(root, 1, 'By time');
  await choose(root, 2, 'Over-sample outcomes');
  expect(store.plpSettings).toMatchObject({
    modelType: 'randomForest', splitType: 'time', samplingStrategy: 'overSample',
  });
  expect(root.textContent).toContain('Target outcome count');
  await choose(root, 2, 'None');
  expect(root.textContent).not.toContain('Target outcome count');
});

it('saves treatment filtering and censoring independently of stratification', async () => {
  store.enabledModules.TreatmentPatterns = true;
  const settings = store.treatmentPatternsSettings;
  Object.assign(settings, { stratify: false, concatTargets: true });
  await render(TreatmentPatterns);
  await clickAction(root, 'Advanced');
  await choose(root, 0, 'Changes');
  await choose(root, 1, 'All');
  await choose(root, 2, 'remove');
  root.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(input => input.click());
  await nextTick();
  expect(settings).toMatchObject({
    filterTreatments: 'Changes', includeTreatments: 'All', censorType: 'remove',
    stratify: true, concatTargets: false,
  });
});

it.each([
  ['CohortMethod', CohortMethod, 'cohortMethodSettings'],
  ['SCCS', Sccs, 'sccsSettings'],
] as const)('warns when %s calibration has no negative controls', async (name, panel, key) => {
  store.enabledModules[name] = true;
  store[key].useEmpiricalCalibration = false;
  await render(panel);
  root.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
  await nextTick();
  expect(store[key].useEmpiricalCalibration).toBe(true);
  expect(root.textContent).toContain('Add negative controls');
  store.negativeControls = [{ cohortId: 3, cohortName: 'Control', outcomeConceptId: 123 }];
  await nextTick();
  expect(root.textContent).not.toContain('Add negative controls');
});
