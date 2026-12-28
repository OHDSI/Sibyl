import CohortIncidencePanel from '../src/views/modules/CohortIncidencePanel.vue';
import CohortMethodPanel from '../src/views/modules/CohortMethodPanel.vue';
import SccsPanel from '../src/views/modules/SccsPanel.vue';
import PlpValidationPanel from '../src/views/modules/PlpValidationPanel.vue';
import EvidenceSynthesisPanel from '../src/views/modules/EvidenceSynthesisPanel.vue';
import CohortsPanel from '../src/views/CohortsPanel.vue';
import OutcomesPanel from '../src/views/OutcomesPanel.vue';
import SidebarNav from '../src/components/SidebarNav.vue';
import { useStudiesStore } from '../src/store/useStudiesStore';
import { nextTick } from 'vue';
import { pinia, root, store, render, seedCohorts, dialog, clickAction, inputValue, setNumbers } from './panelFixture';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import StudyPanel from '../src/views/StudyPanel.vue';
import ModulesPanel from '../src/views/ModulesPanel.vue';
import OverviewPanel from '../src/views/OverviewPanel.vue';
import ExportPanel from '../src/views/ExportPanel.vue';

function button(section: string, text: string) {
  const buttons = root.querySelectorAll<HTMLButtonElement>(section + ' button');
  const match = Array.from(buttons).find(b => b.textContent?.trim() === text || b.ariaLabel === text);
  if (!match) throw new Error('Missing button ' + text + ' in ' + section);
  return match;
}

describe('study design', () => {
  it('reflects an edited study name and clears optional dates back to null', async () => {
    store.studyName = '';
    store.studyStartDate = '2025-03-01';
    await render(StudyPanel);
    expect(root.querySelector('h1')?.textContent).toContain('Untitled Study');
    const fields = root.querySelectorAll<HTMLInputElement>('#sec-setup input');
    const start = Array.from(fields).find(input => input.value === '2025-03-01')!;
    fields[0].value = 'Incidence study';
    fields[0].dispatchEvent(new Event('input', { bubbles: true }));
    start.value = '';
    start.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(root.querySelector('h1')?.textContent).toContain('Incidence study');
    expect(store.studyStartDate).toBeNull();
  });

  it('removes the corresponding outcome when a cohort is removed', async () => {
    seedCohorts();
    await render(StudyPanel);
    const remove = root.querySelectorAll<HTMLButtonElement>('#sec-cohorts [aria-label="Remove cohort"]');
    expect(remove).toHaveLength(2);
    remove[1].click();
    await nextTick();
    expect(store.cohorts.map(c => c.cohortId)).toEqual([12]);
    expect(store.outcomes).toEqual([]);
    expect(root.querySelector('#sec-outcomes')?.textContent).not.toContain('Stroke');
  });

  it('can add and remove shared windows but protects the last window', async () => {
    await render(StudyPanel);
    expect(button('#sec-tar', 'Remove window').disabled).toBe(true);
    button('#sec-tar', 'Add Window').click();
    await nextTick();
    expect(store.timeAtRisk).toHaveLength(2);
    store.timeAtRisk[1].label = 'Follow-up';
    button('#sec-tar', 'Remove window').click();
    await nextTick();
    expect(store.timeAtRisk.map(w => w.label)).toEqual(['Follow-up']);
    expect(button('#sec-tar', 'Remove window').disabled).toBe(true);
  });
});

describe('analysis modules', () => {
  it('shows only enabled sections and keeps diagnostic settings across toggles', async () => {
    for (const key of Object.keys(store.enabledModules) as (keyof typeof store.enabledModules)[]) {
      store.enabledModules[key] = false;
    }
    await render(ModulesPanel);
    expect(root.textContent).toContain('No modules enabled');
    store.toggleModule('CohortDiagnostics');
    await nextTick();
    const setting = () => root.querySelector<HTMLInputElement>('#sec-cohortDiagnostics .card-body input[type=checkbox]')!;
    const before = store.cohortDiagnosticsSettings.runInclusionStatistics;
    setting().click();
    await nextTick();
    expect(store.cohortDiagnosticsSettings.runInclusionStatistics).toBe(!before);
    root.querySelector<HTMLInputElement>('#sec-cohortDiagnostics [data-testid="cs-header"] input')!.click();
    await nextTick();
    expect(root.textContent).toContain('No modules enabled');
    store.toggleModule('CohortDiagnostics');
    await nextTick();
    expect(setting().checked).toBe(!before);
  });

  it('uses target IDs and one-based outcome and risk indices, preferring incidence overrides', async () => {
    seedCohorts();
    store.cohortIncidenceTars = [];
    store.timeAtRisk.push({ ...store.timeAtRisk[0], label: 'Second' });
    await render(ModulesPanel);
    const section = '#sec-cohortIncidence';
    button(section, 'Advanced').click();
    await nextTick();
    button(section, 'Add Analysis').click();
    await nextTick();
    expect(store.cohortIncidenceAnalyses).toEqual([{ targets: [12], outcomes: [1], tars: [1, 2] }]);
    button(section, 'Remove analysis').click();
    button(section, 'Add TAR').click();
    await nextTick();
    button(section, 'Add Analysis').click();
    await nextTick();
    expect(store.cohortIncidenceAnalyses).toEqual([{ targets: [12], outcomes: [1], tars: [1] }]);
    expect(store.timeAtRisk).toHaveLength(2);
  });
});

it('shows configured time-at-risk labels in order and a fallback when no windows remain', async () => {
  const window = store.timeAtRisk[0];
  store.timeAtRisk = [{ ...window, label: 'First month' }, { ...window, label: 'Follow-up' }];
  await render(OverviewPanel);
  const description = () => Array.from(root.querySelectorAll('.overview-tile'))
    .find(tile => tile.querySelector('strong')?.textContent === 'Time-at-Risk')
    ?.querySelector('.summary-description')?.textContent;
  expect(description()).toBe('First month, Follow-up');
  store.timeAtRisk = [];
  await nextTick();
  expect(description()).toBe('Not configured');
});

it('summarizes cohort roles and opens the corresponding design or module section', async () => {
  await render(OverviewPanel);
  expect(root.textContent).toContain('No cohorts defined');
  seedCohorts();
  await nextTick();
  const tiles = Array.from(root.querySelectorAll<HTMLElement>('.overview-tile'));
  const cohorts = tiles.find(tile => tile.textContent?.includes('Cohorts'))!;
  expect(cohorts.textContent).toContain('2 cohort(s): 1 target, 0 comparator, 1 outcome');
  cohorts.click();
  expect(store.activePanel).toBe('study');
  tiles.find(tile => tile.textContent?.includes('Cohort Diagnostics'))!.click();
  expect(store.activePanel).toBe('modules');
});

it('enables export for a complete study and disables it for an invalid clean window', async () => {
  seedCohorts();
  store.studyName = 'Test study';
  store.enabledModules.CohortMethod = false;
  store.enabledModules.SCCS = false;
  await render(ExportPanel);
  const download = button('div', 'Export JSON');
  expect(download.disabled).toBe(false);
  store.outcomes[0].cleanWindow = -1;
  await nextTick();
  expect(download.disabled).toBe(true);
  expect(root.textContent).toContain('cleanWindow < 0');
});

it('renders optional modules and removes their settings panels when disabled', async () => {
  seedCohorts();
  const modules = ['PLP', 'PLPValidation', 'TreatmentPatterns', 'EvidenceSynthesis'] as const;
  for (const name of modules) store.toggleModule(name);
  await render(ModulesPanel);
  expect(root.querySelector('#sec-plp')?.textContent).toContain('Model type');
  expect(root.querySelector('#sec-plpValidation')?.textContent).toContain('No validation designs');
  expect(root.querySelector('#sec-treatmentPatterns')?.textContent).toContain('Stroke');
  expect(root.querySelector('#sec-evidenceSynthesis')?.textContent).toContain('No synthesis analyses');
  for (const name of modules) store.toggleModule(name);
  await nextTick();
  expect(root.querySelector('#sec-plp, #sec-plpValidation, #sec-treatmentPatterns, #sec-evidenceSynthesis')).toBeNull();
  expect(root.querySelector('#sec-cohortDiagnostics')).not.toBeNull();
});


describe('study sidebar', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }));
  });

  async function selectJson(contents: string) {
    const input = root.querySelector<HTMLInputElement>('.sidebar-actions input[type=file]')!;
    const file = new File([contents], 'study.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => contents });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    await nextTick();
  }

  it('waits for confirmation and preserves the name and dates when replacing a design', async () => {
    seedCohorts();
    store.studyName = 'Existing draft';
    store.studyStartDate = '2025-01-01';
    store.studyEndDate = '2025-12-31';
    await render(SidebarNav);
    const emptyDesign = JSON.stringify({ sharedResources: [], moduleSpecifications: [] });
    await selectJson(emptyDesign);
    expect(dialog().textContent).toContain('Replace the study design?');
    await clickAction(dialog(), 'Cancel');
    expect(store.cohorts.map(c => c.cohortId)).toEqual([12, 47]);
    await selectJson(emptyDesign);
    await clickAction(dialog(), 'Replace design');
    expect(store.cohorts).toEqual([]);
    expect(store.studyName).toBe('Existing draft');
    expect(store.studyStartDate).toBe('2025-01-01');
    expect(store.studyEndDate).toBe('2025-12-31');
  });

  it.each(['{', '{"sharedResources":[]}'])('rejects invalid JSON input %s before replacing the draft', async contents => {
    seedCohorts();
    await render(SidebarNav);
    await selectJson(contents);
    expect(document.body.textContent).toContain('Could not read a study specification from this JSON file.');
    expect(store.cohorts.map(c => c.cohortId)).toEqual([12, 47]);
  });

  it('keeps the draft when the confirmed specification contains an invalid module', async () => {
    seedCohorts();
    await render(SidebarNav);
    await selectJson(JSON.stringify({ sharedResources: [], moduleSpecifications: [{}] }));
    await clickAction(dialog(), 'Replace design');
    expect(document.body.textContent).toContain('Unrecognized study specification.');
    expect(store.cohorts.map(c => c.cohortId)).toEqual([12, 47]);
  });

  it('blocks execution when risk windows or cohorts become invalid', async () => {
    seedCohorts();
    store.studyName = 'Incidence';
    store.enabledModules.CohortMethod = false;
    store.enabledModules.SCCS = false;
    await render(SidebarNav);
    const run = button('.sidebar-actions', 'Run');
    expect(run.disabled).toBe(false);
    store.timeAtRisk[0].label = ' ';
    await nextTick();
    expect(run.disabled).toBe(true);
    store.timeAtRisk[0].label = 'Follow-up';
    await nextTick();
    expect(run.disabled).toBe(false);
    store.cohorts = [];
    await nextTick();
    expect(run.disabled).toBe(true);
  });

  it('retains the study name after save errors and allows retry', async () => {
    const studies = useStudiesStore(pinia);
    const save = vi.spyOn(studies, 'saveCurrent').mockRejectedValueOnce(new Error('Offline')).mockResolvedValue('123');
    store.studyName = 'Safety study';
    await render(SidebarNav);
    const action = button('.sidebar-actions', 'Save');
    action.click();
    await vi.waitFor(() => expect(root.textContent).toContain('Offline'));
    expect(store.studyName).toBe('Safety study');
    action.click();
    await vi.waitFor(() => expect(root.textContent).toContain('Saved ·'));
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('navigates between sections and exits an untitled draft without writing', async () => {
    const studies = useStudiesStore(pinia);
    studies.openNew();
    store.studyName = '';
    const save = vi.spyOn(studies, 'saveIfChanged');
    await render(SidebarNav);
    const entries = root.querySelectorAll<HTMLButtonElement>('button.sidebar-item');
    entries[0].click();
    expect(store.activePanel).toBe('overview');
    entries[1].click();
    expect(store.activePanel).toBe('study');
    entries[2].click();
    expect(store.activePanel).toBe('modules');
    await nextTick();
    expect(entries[2].getAttribute('aria-current')).toBe('page');
    expect(button('.sidebar-actions', 'Save').disabled).toBe(true);
    button('.sidebar-nav', 'All Studies').click();
    await nextTick();
    expect(save).not.toHaveBeenCalled();
    expect(studies.mode).toBe('editor');
    await clickAction(dialog(), 'Stay');
    expect(studies.mode).toBe('editor');
    button('.sidebar-nav', 'All Studies').click();
    await nextTick();
    await clickAction(dialog(), 'Discard changes');
    expect(studies.mode).toBe('list');
  });
});

it('maps each diagnostic, characterization and prediction checkbox to its own setting', async () => {
  seedCohorts();
  store.enabledModules.PLP = true;
  await render(ModulesPanel);

  async function toggleGroup<T extends object>(id: string, settings: T, keys: (keyof T)[]) {
    const inputs = root.querySelectorAll<HTMLInputElement>(id + ' .card-body input[type=checkbox]');
    expect(inputs.length).toBeGreaterThanOrEqual(keys.length);
    const before = keys.map(key => settings[key]);
    for (const [index, key] of keys.entries()) {
      inputs[index].click();
      await nextTick();
      expect(settings[key], String(key)).toBe(!before[index]);
    }
    expect(keys.map(key => settings[key])).toEqual(before.map(value => !value));
  }

  await toggleGroup('#sec-cohortDiagnostics', store.cohortDiagnosticsSettings, [
    'runInclusionStatistics', 'runIncludedSourceConcepts', 'runOrphanConcepts',
    'runTimeSeries', 'runVisitContext', 'runBreakdownIndexEvents', 'runIncidenceRate',
    'runCohortRelationship', 'runTemporalCohortCharacterization',
  ]);
  await toggleGroup('#sec-characterization', store.characterizationSettings, [
    'includeTimeToEvent', 'includeDechallengeRechallenge', 'includeTargetBaseline',
    'includeRiskFactors', 'includeCaseSeries',
  ]);
  button('#sec-plp', 'Advanced').click();
  await nextTick();
  await toggleGroup('#sec-plp', store.plpSettings, [
    'useDemographicsGender', 'useDemographicsAgeGroup', 'useConditionGroupEraLongTerm',
    'useDrugGroupEraLongTerm', 'useVisitConceptCountLongTerm', 'useProcedureGroupEraLongTerm',
    'useMeasurementValueLongTerm', 'useObservationEraLongTerm', 'normalize', 'removeRedundancy',
    'removeSubjectsWithPriorOutcome', 'requireTimeAtRisk', 'runCalibration', 'runFeatureEngineering',
    'runSampleData', 'runPreprocessData', 'runModelDevelopment', 'runCovariateSummary', 'skipDiagnostics',
  ]);
}, 20000);

it.each([
  ['CohortMethod', CohortMethodPanel, 'cohortMethodSettings'],
  ['SCCS', SccsPanel, 'sccsSettings'],
] as const)('creates, cancels edits to and deletes a %s analysis', async (module, component, key) => {
  store.enabledModules[module] = true;
  const analyses = store[key].analyses;
  analyses.splice(0);
  await render(component);
  await clickAction(root, 'Add Analysis');
  await inputValue(dialog().querySelector('input')!, 'First pass');
  await clickAction(dialog(), 'Save');
  expect(analyses).toMatchObject([{ analysisId: 1, description: 'First pass' }]);
  await clickAction(root, 'Edit analysis');
  await inputValue(dialog().querySelector('input')!, 'Discarded');
  await clickAction(dialog(), 'Cancel');
  expect(analyses[0].description).toBe('First pass');
  expect(root.querySelector<HTMLButtonElement>('[aria-label="Delete analysis"]')!.disabled).toBe(true);
  await clickAction(root, 'Add Analysis');
  await inputValue(dialog().querySelector('input')!, 'Second pass');
  await clickAction(dialog(), 'Save');
  await clickAction(root, 'Delete analysis');
  expect(analyses).toMatchObject([{ analysisId: 2, description: 'Second pass' }]);
});

it('adds a validation design and removes it without disabling PLP validation', async () => {
  store.enabledModules.PLPValidation = true;
  await render(PlpValidationPanel);
  await clickAction(root, 'Add Model');
  await inputValue(dialog().querySelector('input')!, 'models/example');
  const ids = dialog().querySelectorAll<HTMLInputElement>('input[type=number]');
  await inputValue(ids[0], '12');
  await inputValue(ids[1], '47');
  dialog().querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(field => field.click());
  await clickAction(dialog(), 'Add');
  expect(store.plpValidationSettings.validationDesigns).toMatchObject([{ plpModelPath: 'models/example', targetId: 12, outcomeId: 47 }]);
  await clickAction(root, 'Remove validation design');
  expect(store.plpValidationSettings.validationDesigns).toHaveLength(0);
  expect(store.enabledModules.PLPValidation).toBe(true);
});

it('adds and removes a synthesis analysis', async () => {
  store.enabledModules.EvidenceSynthesis = true;
  await render(EvidenceSynthesisPanel);
  await clickAction(root, 'Add Analysis');
  await inputValue(dialog().querySelector('input')!, 'Pooled estimates');
  await clickAction(dialog(), 'Add');
  expect(store.evidenceSynthesisSettings.analyses).toMatchObject([
    { evidenceSynthesisAnalysisId: 1, description: 'Pooled estimates' },
  ]);
  await clickAction(root, 'Delete analysis');
  expect(store.evidenceSynthesisSettings.analyses).toHaveLength(0);
});

it('commits a manual negative control with numeric identifiers', async () => {
  await render(OutcomesPanel);
  await clickAction(root, 'Add Negative Control');
  const fields = dialog().querySelectorAll('input');
  await inputValue(fields[0], '121');
  await inputValue(fields[1], 'Control');
  await inputValue(fields[2], '456');
  await clickAction(dialog(), 'Add');
  expect(store.negativeControls).toEqual([{ cohortId: 121, cohortName: 'Control', outcomeConceptId: 456 }]);
});

it('preserves subset identity on edit and cleans up assignments on deletion', async () => {
  seedCohorts();
  await render(CohortsPanel);
  await clickAction(root, 'Add Subset Definition');
  await inputValue(dialog().querySelector('input')!, 'First exposure');
  await clickAction(dialog(), 'Add Operator');
  await clickAction(dialog(), 'Save');
  expect(store.cohortSubsetDefinitions).toMatchObject([
    { id: 1000, name: 'First exposure', operators: [{ limitTo: 'firstEver' }] },
  ]);
  await clickAction(root, 'Edit subset');
  await inputValue(dialog().querySelector('input')!, 'Renamed');
  await clickAction(dialog(), 'Save');
  expect(store.cohortSubsetDefinitions[0]).toMatchObject({ id: 1000, name: 'Renamed' });
  store.cohortSubsetAssignments = [{ cohortId: 12, subsetIds: [1000] }];
  await clickAction(root, 'Delete subset');
  expect(store.cohortSubsetDefinitions).toEqual([]);
  expect(store.cohortSubsetAssignments).toEqual([]);
});

it('writes numeric advanced parameters to the intended analysis modules', async () => {
  seedCohorts();
  store.enabledModules.PLP = true;
  store.enabledModules.TreatmentPatterns = true;
  store.enabledModules.EvidenceSynthesis = true;
  store.plpSettings.runCalibration = true;
  store.plpSettings.samplingStrategy = 'underSample';
  await render(ModulesPanel);
  const cases = [
    ['cohortDiagnostics', store.cohortDiagnosticsSettings, {
      minCharacterizationMean: 0.02, irWashoutPeriod: 182,
    }],
    ['characterization', store.characterizationSettings, {
      minPriorObservation: 200, dechallengeStopInterval: 15, dechallengeEvaluationWindow: 45,
      casePreTargetDuration: 120, casePostOutcomeDuration: 90, minCharacterizationMean: 0.03,
    }],
    ['treatmentPatterns', store.treatmentPatternsSettings, {
      maxPathLength: 9, combinationWindow: 21, eraCollapseSize: 30, minEraDuration: 5,
      minPostCombinationDuration: 4, minCellCount: 11, ageWindow: 8, indexDateOffset: 2,
    }],
    ['plp', store.plpSettings, {
      maxSampleSize: 45000, testFraction: 0.15, nfold: 7, minFraction: 0.002,
      washoutPeriod: 99, priorOutcomeLookback: 365, samplingNumberOutcomesToSampleTo: 140, calibrationBins: 9,
    }],
    ['evidenceSynthesis', store.evidenceSynthesisSettings, {
      mdrrThreshold: 1.8, easeThreshold: 0.1, i2Threshold: 0.3, tauThreshold: 0.2, alpha: 0.04,
    }],
  ] as const;
  for (const [id, settings, values] of cases) {
    const section = '#sec-' + id;
    await clickAction(root.querySelector(section)!, 'Advanced');
    const fields = root.querySelectorAll<HTMLInputElement>(section + ' input[type=number]');
    expect(fields.length, id).toBe(Object.keys(values).length);
    for (const [index, value] of Object.values(values).entries()) {
      await inputValue(fields[index], String(value));
    }
    expect(settings, id).toMatchObject(values);
  }
}, 20000);

it('keeps SCCS and PLP windows independent from shared risk windows', async () => {
  store.sccsTimeAtRiskOverride = null;
  await render(StudyPanel);
  const section = root.querySelector<HTMLElement>('#sec-tar')!;
  await clickAction(section, 'Advanced');
  const toggle = section.querySelector<HTMLInputElement>('input[type=checkbox]')!;
  toggle.click();
  await nextTick();
  const windows = [store.timeAtRisk, store.sccsTimeAtRiskOverride, store.plpTimeAtRiskOverride];
  const tables = section.querySelectorAll('table');
  expect(tables).toHaveLength(3);
  for (const [index, table] of tables.entries()) {
    const inputs = table.querySelectorAll('input');
    await inputValue(inputs[0], 'Risk ' + index);
    const numbers = table.querySelectorAll('input[type=number]');
    await inputValue(numbers[0], String(index + 1));
    await inputValue(numbers[1], String(index + 20));
    expect(windows[index]?.[0]).toMatchObject({
      label: 'Risk ' + index, riskWindowStart: index + 1, riskWindowEnd: index + 20,
    });
  }
  const add = Array.from(section.querySelectorAll('button')).filter(b => b.textContent?.trim() === 'Add Window');
  for (const index of [1, 2]) {
    add[index].click();
    await nextTick();
    expect(windows[index]).toHaveLength(2);
    await clickAction(tables[index], 'Remove window');
    expect(windows[index]).toHaveLength(1);
  }
  toggle.click();
  await nextTick();
  expect(store.sccsTimeAtRiskOverride).toBeNull();
  expect(store.timeAtRisk[0].label).toBe('Risk 0');
});

it('edits incidence strata and removes local windows without changing the shared window', async () => {
  store.cohortIncidenceTars = [];
  await render(CohortIncidencePanel);
  const settings = store.cohortIncidenceSettings;
  const before = [settings.byAge, settings.byGender, settings.byYear];
  root.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(input => input.click());
  await clickAction(root, 'Advanced');
  expect([settings.byAge, settings.byGender, settings.byYear]).toEqual(before.map(v => !v));
  await inputValue(root.querySelector('input[type=text]')!, '20, invalid, 45, 65');
  expect(settings.ageBreaks).toEqual([20, 45, 65]);
  await clickAction(root, 'Add TAR');
  const table = root.querySelector('table')!;
  await inputValue(table.querySelector('input')!, 'Custom');
  await setNumbers(table, [3, 31]);
  expect(store.cohortIncidenceTars).toMatchObject([{ label: 'Custom', riskWindowStart: 3, riskWindowEnd: 31 }]);
  await clickAction(root, 'Remove TAR');
  expect(store.cohortIncidenceTars).toEqual([]);
  expect(store.timeAtRisk[0].label).not.toBe('Custom');
});

it('filters invalid concept IDs and customizes cohort method covariate windows', async () => {
  await render(CohortMethodPanel);
  await clickAction(root, 'Advanced');
  await setNumbers(root, [15000, 12000]);
  const fields = root.querySelectorAll<HTMLInputElement>('input[type=text]');
  await inputValue(fields[0], '12, -1, , bad, 42');
  await inputValue(fields[1], 'Clinical');
  const settings = store.cohortMethodSettings;
  expect(settings).toMatchObject({
    includedCovariateConceptIds: [12, 42], customCovariateGroupName: 'Clinical',
    maxCohortSizeForFitting: 15000, maxCovBalanceCohortSize: 12000,
  });
  await clickAction(root, 'Customize covariate features…');
  await setNumbers(dialog(), [-365, -45, -2]);
  expect(settings.covariateWindows).toMatchObject({ longTermStartDays: -365, shortTermStartDays: -45, endDays: -2 });
  const before = Object.values(settings.covariateFeatures).filter(Boolean).length;
  dialog().querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
  await nextTick();
  expect(Math.abs(Object.values(settings.covariateFeatures).filter(Boolean).length - before)).toBe(1);
});

it('saves SCCS era windows and time effects together', async () => {
  const settings = store.sccsSettings;
  settings.analyses.splice(0);
  await render(SccsPanel);
  await setNumbers(root, [5000]);
  expect(settings.maxCasesPerOutcome).toBe(5000);
  await clickAction(root, 'Add Analysis');
  const rows = () => dialog().querySelectorAll('tbody tr');
  const count = rows().length;
  await clickAction(dialog(), 'Add Era Window');
  expect(rows()).toHaveLength(count + 1);
  await clickAction(dialog(), 'Remove era window');
  expect(rows()).toHaveLength(count);
  const row = rows()[0];
  await inputValue(row.querySelector('input')!, 'Exposure');
  await setNumbers(row, [4, 22]);
  const effects = Array.from(dialog().querySelectorAll<HTMLInputElement>('input[type=checkbox]')).slice(-3);
  const expected = effects.map(input => !input.checked);
  effects.forEach(input => input.click());
  const numbers = Array.from(dialog().querySelectorAll<HTMLInputElement>('input[type=number]')).slice(-3);
  for (const [index, value] of ['88', '6', '5'].entries()) await inputValue(numbers[index], value);
  await clickAction(dialog(), 'Save');
  const analysis = settings.analyses[0];
  expect(analysis.eraWindows[0]).toMatchObject({ label: 'Exposure', start: 4, end: 22 });
  expect(analysis).toMatchObject({ naivePeriod: 88, calendarTimeKnots: 6, seasonalityKnots: 5 });
  expect([analysis.includeAgeEffect, analysis.includeSeasonality, analysis.includeCalendarTime]).toEqual(expected);
});

it('retains the editor on a failed Back, then safely returns after saving', async () => {
  const studies = useStudiesStore(pinia);
  studies.openNew();
  store.studyName = 'Retain me';
  vi.spyOn(studies,'saveIfChanged').mockRejectedValueOnce(Error('Save failed')).mockResolvedValueOnce(true);
  await render(SidebarNav);
  button('.sidebar-nav', 'All Studies').click();
  await vi.waitFor(() => expect(root.textContent).toContain('Save failed'));
  expect(studies.mode).toBe('editor');
  expect(store.studyName).toBe('Retain me');
  button('.sidebar-nav', 'All Studies').click();
  await vi.waitFor(() => expect(studies.mode).toBe('list'));
});

it('reports unresolved cohorts, then exports the repaired study as a pinned revision', async () => {
  const { webcrypto } = await import('node:crypto');
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('localStorage', window.localStorage);
  seedCohorts();
  store.studyName = 'Test study';
  store.enabledModules.CohortMethod = false;
  store.enabledModules.SCCS = false;
  await render(ExportPanel);
  const download = button('div','Export package');
  download.click();
  await vi.waitFor(() => expect(root.textContent).toContain('Unresolved'));
  for (const cohort of store.cohorts) cohort.cohortDefinition = '{"ConceptSets":[]}';
  const clicked = vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(() => {});
  const create = vi.fn().mockReturnValue('blob:study');
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = create;
    static revokeObjectURL = vi.fn();
  });
  await nextTick();
  download.click();
  await vi.waitFor(() => expect(clicked).toHaveBeenCalledOnce());
  expect(clicked.mock.instances[0].download).toBe('study.zip');
  expect(JSON.parse(localStorage.getItem('sibyl:study-revisions')!)[0]).toMatchObject({
    name:'Test study', revision: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  await vi.waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:study'), { timeout: 3000 });
  clicked.mockRestore();
  localStorage.removeItem('sibyl:study-revisions');
});

it('explains comparison prerequisites and keeps the design sections expanded', async () => {
  store.cohorts = [];
  await render(StudyPanel);
  const comparisons = root.querySelector('#sec-comparisons')!;
  expect(comparisons.textContent).toContain('Add a Target and a Comparator cohort first.');
  expect(comparisons.textContent).not.toContain('Add Comparison');
  expect(root.querySelectorAll('.study-section')).toHaveLength(5);
  expect(root.querySelector('.study-section [aria-expanded][data-testid="cs-header"]')).toBeNull();
});

it('renders the complete navigation label and updates save feedback while editing', async () => {
  const studies = useStudiesStore(pinia);
  studies.openNew();
  await render(SidebarNav);
  expect(root.textContent).toContain('Outcomes & negative controls');
  expect(root.querySelector('[role=status]')?.textContent).toContain('Unsaved changes');
  studies.saving = true;
  await nextTick();
  expect(root.querySelector('[role=status]')?.textContent).toContain('Saving');
});
