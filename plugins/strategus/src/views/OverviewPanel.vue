<template>
  <div>
    <!-- Study-type guidance banner -->
    <AtlasAlert
      v-if="studyTypePreset"
      severity="info"
      variant="tonal"
      class="mb-4"
    >
      <div class="text-subtitle-2">{{ studyTypePreset.label }}</div>
      <div class="text-body-2 mb-1">{{ studyTypePreset.question }}</div>
      <div class="text-caption">Define: {{ studyTypePreset.requiredRoles.join(' · ') }}</div>
    </AtlasAlert>

    <!-- Page header -->
    <div class="text-overline text-medium-emphasis">
      Strategus Analysis
    </div>
    <div style="width: 28px; height: 2px; background: var(--atlas-color-accent); margin-bottom: 8px" />
    <div class="d-flex align-start justify-space-between mb-1">
      <div>
        <h1 class="text-h4 font-weight-light text-primary mb-1">
          {{ store.studyName || 'New Analysis' }}
        </h1>
        <p
          v-if="store.description"
          class="text-body-2 text-medium-emphasis"
        >
          {{ store.description }}
        </p>
      </div>
    </div>

    <p role="status" class="text-body-2">
      {{ validation.canExport.value ? 'Ready to run' : 'Review the sections that need input before running this study.' }}
    </p>
    <!-- Study Design section -->
    <div class="section-label text-overline text-medium-emphasis mt-4 mb-2">
      Study Design
    </div>

    <AtlasRow dense>
      <AtlasCol
        v-for="card in designCards"
        :key="card.panel"
        cols="12"
        sm="6"
        lg="4"
      >
        <AtlasSummaryCard class="overview-tile"
          :title="card.title"
          :description="card.description"
          :status="readiness(card.status)"
          @click="card.anchor ? goToDesignSection(card.anchor) : store.activePanel = card.panel"
        />
      </AtlasCol>
    </AtlasRow>

    <!-- Enabled Modules section -->
    <template v-if="enabledModules.length > 0">
      <div class="section-label text-overline text-medium-emphasis mt-4 mb-2">
        Enabled Modules ({{ enabledModules.length }})
      </div>
      <AtlasRow dense>
        <AtlasCol
          v-for="mod in enabledModules"
          :key="mod.panel"
          cols="12"
          sm="6"
          lg="4"
        >
          <AtlasSummaryCard class="overview-tile"
            :title="mod.title"
            :description="mod.description"
            :status="readiness(mod.status)"
            @click="goToModuleSection(mod.anchor)"
          />
        </AtlasCol>
      </AtlasRow>
    </template>

  </div>
</template>

<script setup lang="ts">
import { computed, nextTick } from 'vue';
import { AtlasAlert, AtlasSummaryCard, AtlasRow, AtlasCol } from '@ohdsi/atlas-ui';
import { useStrategusStore } from '../store/useStrategusStore';
import { useValidation } from '../store/validation';
import { getPreset } from '../services/StudyTypePresets';
import type { SidebarItem } from '../models/Validation';
import { readiness } from './readiness';

const store = useStrategusStore();
const validation = useValidation();

const studyTypePreset = computed(() => store.studyType ? getPreset(store.studyType) : null);

// ── Design cards ──────────────────────────────────────────────────────────────

function goToDesignSection(anchorId: string) {
  store.activePanel = 'study';
  // wait for next tick so the panel renders before scrolling
  void nextTick(() => {
    const target = document.getElementById(anchorId);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

function goToModuleSection(anchorId: string) {
  store.activePanel = 'modules';
  void nextTick(() => {
    const target = document.getElementById(anchorId);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

const designCards = computed(() => [
  {
    panel: 'study' as SidebarItem,
    anchor: 'sec-setup',
    title: 'Setup',
    description: setupDescription.value,
    status: validation.statusFor('setup'),
  },
  {
    panel: 'study' as SidebarItem,
    anchor: 'sec-cohorts',
    title: 'Cohorts',
    description: cohortDescription.value,
    status: validation.statusFor('cohorts'),
  },
  {
    panel: 'study' as SidebarItem,
    anchor: 'sec-comparisons',
    title: 'Comparisons',
    description: comparisonDescription.value,
    status: validation.statusFor('comparisons'),
  },
  {
    panel: 'study' as SidebarItem,
    anchor: 'sec-outcomes',
    title: 'Outcomes',
    description: outcomeDescription.value,
    status: validation.statusFor('outcomes'),
  },
  {
    panel: 'study' as SidebarItem,
    anchor: 'sec-tar',
    title: 'Time-at-Risk',
    description: tarDescription.value,
    status: validation.statusFor('tar'),
  },
]);

const setupDescription = computed(() => {
  if (!store.studyName) return 'No study name set';
  const parts: string[] = [];
  if (store.studyStartDate) parts.push(`from ${store.studyStartDate}`);
  if (store.studyEndDate) parts.push(`to ${store.studyEndDate}`);
  return parts.length > 0 ? parts.join(' ') : 'All available data';
});

const cohortDescription = computed(() => {
  const n = store.cohorts.length;
  if (n === 0) return 'No cohorts defined';
  const targets = store.cohorts.filter((c) => c.role === 'Target').length;
  const comparators = store.cohorts.filter((c) => c.role === 'Comparator').length;
  const outcomes = store.cohorts.filter((c) => c.role === 'Outcome').length;
  return `${n} cohort(s): ${targets} target, ${comparators} comparator, ${outcomes} outcome`;
});

const comparisonDescription = computed(() => {
  const n = store.comparisons.length;
  if (n === 0) return 'No TCIs defined';
  return `${n} target-comparator-indication(s)`;
});

const outcomeDescription = computed(() => {
  const n = store.outcomes.length;
  const nc = store.negativeControls.length;
  if (n === 0) return 'No outcomes defined';
  return nc > 0 ? `${n} outcome(s), ${nc} negative control(s)` : `${n} outcome(s)`;
});

const tarDescription = computed(() => {
  return store.timeAtRisk.map(window => window.label).filter(Boolean).join(', ') || 'Not configured';
});

// ── Module definitions ────────────────────────────────────────────────────────

const allModuleDefinitions = [
  { panel: 'cohortDiagnostics', anchor: 'sec-cohortDiagnostics', title: 'Cohort Diagnostics', moduleName: 'CohortDiagnostics' },
  { panel: 'characterization', anchor: 'sec-characterization', title: 'Characterization', moduleName: 'Characterization' },
  { panel: 'cohortIncidence', anchor: 'sec-cohortIncidence', title: 'Cohort Incidence', moduleName: 'CohortIncidence' },
  { panel: 'cohortMethod', anchor: 'sec-cohortMethod', title: 'Cohort Method', moduleName: 'CohortMethod' },
  { panel: 'sccs', anchor: 'sec-sccs', title: 'SCCS', moduleName: 'SCCS' },
  { panel: 'plp', anchor: 'sec-plp', title: 'Prediction', moduleName: 'PLP' },
  { panel: 'plpValidation', anchor: 'sec-plpValidation', title: 'PLP Validation', moduleName: 'PLPValidation' },
  { panel: 'treatmentPatterns', anchor: 'sec-treatmentPatterns', title: 'Treatment Patterns', moduleName: 'TreatmentPatterns' },
  { panel: 'evidenceSynthesis', anchor: 'sec-evidenceSynthesis', title: 'Evidence Synthesis', moduleName: 'EvidenceSynthesis' },
] as const;

const enabledModules = computed(() =>
  allModuleDefinitions
    .filter((m) => store.isModuleEnabled(m.moduleName as Parameters<typeof store.isModuleEnabled>[0]))
    .map((m) => ({
      ...m,
      panel: m.panel as SidebarItem,
      description: validation.moduleStatus(m.panel as Parameters<typeof validation.moduleStatus>[0]).message,
      status: validation.moduleStatus(m.panel as Parameters<typeof validation.moduleStatus>[0]),
    }))
);

</script>

<style scoped>
.overview-tile { width: 100%; height: 100%; }
</style>
