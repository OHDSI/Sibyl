import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App, type Component } from 'vue';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { createVuetify } from 'vuetify';
import { VExpandTransition, VListItemTitle, VListItemSubtitle } from 'vuetify/components';
import { useStrategusStore } from '../src/store/useStrategusStore';
import StudyPanel from '../src/views/StudyPanel.vue';
import ModulesPanel from '../src/views/ModulesPanel.vue';
import OverviewPanel from '../src/views/OverviewPanel.vue';
import ExportPanel from '../src/views/ExportPanel.vue';

let pinia: Pinia;
let app: App;
let root: HTMLDivElement;
let store: ReturnType<typeof useStrategusStore>;

beforeEach(() => {
  vi.stubGlobal('visualViewport', undefined);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  root = document.createElement('div');
  document.body.appendChild(root);
  pinia = createPinia();
  setActivePinia(pinia);
  store = useStrategusStore(pinia);
});

afterEach(() => {
  app?.unmount();
  root.remove();
  setActivePinia(undefined);
  vi.unstubAllGlobals();
});

async function render(panel: Component) {
  app = createApp(panel);
  app.use(pinia);
  app.provide('messageBus', null);
  app.use(createVuetify({ components: { VExpandTransition, VListItemTitle, VListItemSubtitle } }));
  app.mount(root);
  await nextTick();
}

function button(section: string, text: string) {
  const buttons = root.querySelectorAll<HTMLButtonElement>(section + ' button');
  const match = Array.from(buttons).find(b => b.textContent?.trim() === text || b.ariaLabel === text);
  if (!match) throw new Error('Missing button ' + text + ' in ' + section);
  return match;
}

function seedCohorts() {
  store.cohorts = [
    { cohortId: 12, cohortName: 'Exposed', role: 'Target', subjectCount: null, cohortDefinition: '' },
    { cohortId: 47, cohortName: 'Stroke', role: 'Outcome', subjectCount: null, cohortDefinition: '' },
  ];
  store.outcomes = [{ cohortId: 47, cleanWindow: 0 }];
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
    root.querySelector<HTMLInputElement>('#sec-cohortDiagnostics h2 input')!.click();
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
