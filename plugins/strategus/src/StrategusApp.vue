<template>
  <StrategusLayout>
    <component :is="activeComponent" />
    <StudyTypePicker v-model="showTypePicker" @select="onTypeSelected" />
  </StrategusLayout>
</template>

<script setup lang="ts">
import { computed, provide, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import StudyTypePicker from './components/StudyTypePicker.vue';
import { applyStudyTypePreset, type StudyTypeId } from './services/StudyTypePresets';
import StrategusLayout from './components/StrategusLayout.vue';
import OverviewPanel from './views/OverviewPanel.vue';
import DesignPanel from './views/DesignPanel.vue';
import StudySetupPanel from './views/StudySetupPanel.vue';
import CohortsPanel from './views/CohortsPanel.vue';
import ComparisonsPanel from './views/ComparisonsPanel.vue';
import OutcomesPanel from './views/OutcomesPanel.vue';
import TimeAtRiskPanel from './views/TimeAtRiskPanel.vue';
import ExportPanel from './views/ExportPanel.vue';
import CohortDiagnosticsPanel from './views/modules/CohortDiagnosticsPanel.vue';
import CharacterizationPanel from './views/modules/CharacterizationPanel.vue';
import CohortIncidencePanel from './views/modules/CohortIncidencePanel.vue';
import CohortMethodPanel from './views/modules/CohortMethodPanel.vue';
import SccsPanel from './views/modules/SccsPanel.vue';
import PlpPanel from './views/modules/PlpPanel.vue';
import PlpValidationPanel from './views/modules/PlpValidationPanel.vue';
import TreatmentPatternsPanel from './views/modules/TreatmentPatternsPanel.vue';
import EvidenceSynthesisPanel from './views/modules/EvidenceSynthesisPanel.vue';
import { useStrategusStore } from './store/useStrategusStore';
import { useStudiesStore } from './store/useStudiesStore';

const props = defineProps<{ authContext: unknown; messageBus: unknown }>();
provide('messageBus', props.messageBus);
const store = useStrategusStore();
const studiesStore = useStudiesStore();

const panelMap: Record<string, unknown> = {
  overview: OverviewPanel,
  // study + modules are one combined, scrollable page now
  study: DesignPanel,
  modules: DesignPanel,
  setup: StudySetupPanel,
  cohorts: CohortsPanel,
  comparisons: ComparisonsPanel,
  outcomes: OutcomesPanel,
  tar: TimeAtRiskPanel,
  export: ExportPanel,
  cohortDiagnostics: CohortDiagnosticsPanel,
  characterization: CharacterizationPanel,
  cohortIncidence: CohortIncidencePanel,
  cohortMethod: CohortMethodPanel,
  sccs: SccsPanel,
  plp: PlpPanel,
  plpValidation: PlpValidationPanel,
  treatmentPatterns: TreatmentPatternsPanel,
  evidenceSynthesis: EvidenceSynthesisPanel,
};

const activeComponent = computed(() => panelMap[store.activePanel] ?? DesignPanel);

const showTypePicker = ref(false);

function onTypeSelected(id: StudyTypeId | null): void {
  if (id) applyStudyTypePreset(store as unknown as Parameters<typeof applyStudyTypePreset>[0], id);
  store.activePanel = 'study';
}

// The combined Studies plugin overview is the single entry point for browsing
// studies + notebooks, so Strategus no longer surfaces its own standalone list.
// Whenever the editor closes (Back, or after delete) — i.e. the store returns to
// 'list' mode — bounce to the Studies overview instead of rendering the local
// StudiesListView.
function goToStudiesOverview(): void {
  (props.messageBus as { send?: (t: string, p: unknown) => void })?.send?.(
    'navigation:request',
    { path: '/plugins/studies-plugin/' },
  );
}
// Fallback when a load fails and nothing is open. A push would leave a dead entry
// under Back, so step back if there is a previous in-app entry; otherwise replace
// this entry with the overview. Writing another plugin's path is deliberate: a
// replace is safe only when nothing was mounted before, which back === null implies.
function leaveAfterFailedLoad(): void {
  const state: unknown = history.state;
  if ((state as { back?: unknown } | null)?.back) {
    (props.messageBus as { send?: (t: string, p?: unknown) => void })?.send?.('navigation:back');
    return;
  }
  const path = '/plugins/studies-plugin/';
  // Same vue-router bookkeeping as writeHashQuery: `current` must follow the URL.
  const nextState =
    state && typeof state === 'object' && typeof (state as { current?: unknown }).current === 'string'
      ? { ...state, current: path }
      : state;
  // single-spa echoes this as a popstate; the path guard then rejects it.
  history.replaceState(nextState, '', `#${path}`);
}
watch(
  () => studiesStore.mode,
  (mode) => {
    if (mode === 'list') goToStudiesOverview();
  },
);

// Deep-link: the jobs "Open in Strategus" affordance navigates here with
// ?definition=<rowId> (fetch + open a server-stored definition); the Studies
// "Local" tab navigates here with ?study=<rowId> (open a stored study) or
// ?new=1 (start a fresh study). Only one fires, in that precedence order.
// Under Atlas3's hash routing (createWebHashHistory), query params live in
// window.location.hash (e.g. "#/plugins/strategus-plugin/?new=1"), not
// window.location.search, which is always empty here.
// The hash is read on mount, and again on every hashchange/popstate while mounted.
function readHashQuery(): URLSearchParams {
  const hash = window.location.hash || '';
  const i = hash.indexOf('?');
  return i >= 0 ? new URLSearchParams(hash.slice(i + 1)) : new URLSearchParams();
}

// Copied from NotebookApp.vue in plugins/notebook-plugin (Sibyl PR #25).
// Keeps the deep link in step with the study on screen, so a reload or a
// copied URL opens that study rather than the one the page was entered with.
// The entry is replaced in place: switching studies is not a navigation, and
// Back should still leave the plugin. The host's only navigation
// message ("navigation:request") always pushes, hence history directly.
function writeHashQuery(query: string): void {
  const hash = window.location.hash || '';
  // No hash route means a host this deep link does not work under anyway.
  if (!hash.startsWith('#/')) return;
  const i = hash.indexOf('?');
  const next = `${i >= 0 ? hash.slice(0, i) : hash}?${query}`;
  if (next === hash) return;
  // vue-router keeps its position in history.state and writes `current` back
  // to this entry's URL on its next push, so it has to follow the new URL.
  const state: unknown = window.history.state;
  const nextState =
    state && typeof state === 'object' && typeof (state as { current?: unknown }).current === 'string'
      ? { ...state, current: next.slice(1) }
      : state;
  window.history.replaceState(nextState, '', next);
}

// The "/plugins/<id>" segment this app was mounted under. A load can settle
// after the user has left for another plugin, and must not write to its URL.
let ownSegment = '';
function stillOnOwnPath(): boolean {
  const hash = window.location.hash || '';
  if (!ownSegment || !hash.startsWith(ownSegment)) return false;
  const next = hash[ownSegment.length];
  return next === undefined || next === '/' || next === '?';
}

// The study id on screen or loading. Under Atlas3, single-spa echoes every
// history.replaceState as a popstate, so our own URL writes re-enter the
// handler; it ignores an id equal to wantedId.
let wantedId: string | null = null;

function idInUrl(): string | null {
  const params = readHashQuery();
  return params.get('definition') ?? params.get('study');
}

// wantedId is set to the id the new URL names BEFORE the URL is written, so
// the echoed popstate is ignored instead of reloading (and clobbering) a study.
function pointUrlAt(id: string | null): void {
  wantedId = id;
  if (!stillOnOwnPath()) return;
  writeHashQuery(id ? `study=${encodeURIComponent(id)}` : 'new=1');
}

function onUrlChange(): void {
  if (!stillOnOwnPath()) return;
  const id = idInUrl();
  if (!id || id === wantedId) return;
  wantedId = id;
  studiesStore.openStudy(id).then(
    (applied) => {
      if (applied) showTypePicker.value = false;
    },
    (e) => {
      console.error('Failed to load study', id, e);
      if (studiesStore.currentRowId === null && studiesStore.mode !== 'editor') {
        if (stillOnOwnPath()) leaveAfterFailedLoad();
      } else pointUrlAt(studiesStore.currentRowId); // revert to the study still open
    },
  );
}

watch(
  () => studiesStore.currentRowId,
  (id) => {
    if (!id) return;
    // First save of a ?new study: put its id in the URL, without a new history entry.
    if (idInUrl() !== id) pointUrlAt(id);
    else wantedId = id;
  },
);

onMounted(() => {
  if (typeof window === 'undefined') return;
  ownSegment = /^#\/plugins\/[^/?]+/.exec(window.location.hash || '')?.[0] ?? '';
  window.addEventListener('hashchange', onUrlChange);
  window.addEventListener('popstate', onUrlChange);
  const params = readHashQuery();
  // A server definition IS an analysis_definition rowId now, so both
  // deep-links resolve through the same store method.
  const studyId = params.get('definition') ?? params.get('study');
  if (studyId) {
    wantedId = studyId;
    studiesStore.openStudy(studyId).catch((e) => {
      console.error('Failed to load study', studyId, e);
      // Nothing was ever opened, so don't leave a blank editor behind.
      if (stillOnOwnPath()) leaveAfterFailedLoad();
    });
  } else if (params.has('new')) {
    store.resetToDefaults();
    studiesStore.openNew();
    // New studies start from the type picker; the chosen preset pre-selects
    // modules and defaults before the design page shows.
    showTypePicker.value = true;
  } else {
    // Direct navigation with no deep-link would otherwise show the standalone
    // Strategus list; send the user to the combined Studies overview instead.
    goToStudiesOverview();
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('hashchange', onUrlChange);
  window.removeEventListener('popstate', onUrlChange);
});
</script>
