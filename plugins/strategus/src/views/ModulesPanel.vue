<template>
  <div class="modules-panel">
    <div class="text-overline text-medium-emphasis">
      Strategus Analysis
    </div>
    <div style="width: 28px; height: 2px; background: var(--atlas-color-accent); margin: 4px 0 8px" />
    <h1 class="text-h4 font-weight-light text-primary mb-1">
      Modules
    </h1>
    <p class="text-body-2 text-medium-emphasis mb-3">
      Toggle each module to include it in the spec. Settings appear inline when enabled.
    </p>

    <!-- Only enabled modules render here; toggle modules on/off from the left nav. -->
    <AtlasCollapsibleSection
      v-for="(mod, index) in enabledSections"
      :id="mod.id"
      :key="mod.id"
      class="module-section"
      fixed
      tabindex="-1"
      :badge="index + 1"
      :title="mod.title"
      :state-chip="readiness(statusFor(mod.key))"
      :description="statusFor(mod.key).message"
    >
      <template #controls>
        <AtlasSwitch :model-value="true" :aria-label="mod.title"
          @update:model-value="store.toggleModule(mod.moduleName)" />
      </template>
      <component :is="mod.component" :embedded="true" />
    </AtlasCollapsibleSection>
    <AtlasEmptyState v-if="!enabledSections.length" inline title="No modules enabled."
      hint="Turn on a module in the side menu to configure it here." />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { AtlasCollapsibleSection, AtlasSwitch, AtlasEmptyState } from '@ohdsi/atlas-ui';
import { readiness } from './readiness';
import CohortDiagnosticsPanel from './modules/CohortDiagnosticsPanel.vue';
import CharacterizationPanel from './modules/CharacterizationPanel.vue';
import CohortIncidencePanel from './modules/CohortIncidencePanel.vue';
import CohortMethodPanel from './modules/CohortMethodPanel.vue';
import SccsPanel from './modules/SccsPanel.vue';
import PlpPanel from './modules/PlpPanel.vue';
import PlpValidationPanel from './modules/PlpValidationPanel.vue';
import TreatmentPatternsPanel from './modules/TreatmentPatternsPanel.vue';
import EvidenceSynthesisPanel from './modules/EvidenceSynthesisPanel.vue';
import { useStrategusStore } from '../store/useStrategusStore';
import { useValidation } from '../store/validation';
import type { SidebarItem } from '../models/Validation';

type ModuleName =
  | 'CohortDiagnostics'
  | 'Characterization'
  | 'CohortIncidence'
  | 'CohortMethod'
  | 'SCCS'
  | 'PLP'
  | 'PLPValidation'
  | 'TreatmentPatterns'
  | 'EvidenceSynthesis';

const store = useStrategusStore();
const { statusFor } = useValidation();

interface ModuleSection {
  id: string;
  key: SidebarItem;
  moduleName: ModuleName;
  title: string;
  component: unknown;
}

const moduleSections = computed<ModuleSection[]>(() => [
  { id: 'sec-cohortDiagnostics', key: 'cohortDiagnostics', moduleName: 'CohortDiagnostics', title: 'Cohort Diagnostics', component: CohortDiagnosticsPanel },
  { id: 'sec-characterization', key: 'characterization', moduleName: 'Characterization', title: 'Characterization', component: CharacterizationPanel },
  { id: 'sec-cohortIncidence', key: 'cohortIncidence', moduleName: 'CohortIncidence', title: 'Incidence', component: CohortIncidencePanel },
  { id: 'sec-cohortMethod', key: 'cohortMethod', moduleName: 'CohortMethod', title: 'Cohort Method', component: CohortMethodPanel },
  { id: 'sec-sccs', key: 'sccs', moduleName: 'SCCS', title: 'SCCS', component: SccsPanel },
  { id: 'sec-plp', key: 'plp', moduleName: 'PLP', title: 'Prediction', component: PlpPanel },
  { id: 'sec-plpValidation', key: 'plpValidation', moduleName: 'PLPValidation', title: 'PLP Validation', component: PlpValidationPanel },
  { id: 'sec-treatmentPatterns', key: 'treatmentPatterns', moduleName: 'TreatmentPatterns', title: 'Treatment Patterns', component: TreatmentPatternsPanel },
  { id: 'sec-evidenceSynthesis', key: 'evidenceSynthesis', moduleName: 'EvidenceSynthesis', title: 'Evidence Synthesis', component: EvidenceSynthesisPanel },
]);

const enabledSections = computed(() =>
  moduleSections.value.filter((mod) => store.isModuleEnabled(mod.moduleName))
);

</script>

<style scoped>
.module-section {
  margin-block: 16px;
  scroll-margin-top: 24px;
}
</style>
