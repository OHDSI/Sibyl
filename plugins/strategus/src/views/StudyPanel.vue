<template>
  <div class="study-panel">
    <!-- Page header -->
    <div class="text-overline text-medium-emphasis">
      Strategus Analysis
    </div>
    <div style="width: 28px; height: 2px; background: var(--atlas-color-accent); margin: 4px 0 8px" />
    <h1 class="text-h4 font-weight-light text-primary mb-1">
      {{ store.studyName.trim() || 'Untitled Study' }}
    </h1>
    <p class="text-body-2 text-medium-emphasis mb-3">
      Configure cohorts, comparisons, time-at-risk and analysis modules.
    </p>

    <!-- Design sections -->
    <AtlasCollapsibleSection
      v-for="(section, index) in designSections"
      :id="section.id"
      :key="section.id"
      class="study-section"
      fixed
      tabindex="-1"
      :badge="index + 1"
      :title="section.title"
      :state-chip="readiness(statusFor(section.key))"
      :description="statusFor(section.key).message"
    >
      <component :is="section.component" :embedded="true" />
    </AtlasCollapsibleSection>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { AtlasCollapsibleSection } from '@ohdsi/atlas-ui';
import { readiness } from './readiness';
import StudySetupPanel from './StudySetupPanel.vue';
import CohortsPanel from './CohortsPanel.vue';
import ComparisonsPanel from './ComparisonsPanel.vue';
import OutcomesPanel from './OutcomesPanel.vue';
import TimeAtRiskPanel from './TimeAtRiskPanel.vue';
import { useStrategusStore } from '../store/useStrategusStore';
import { useValidation } from '../store/validation';
import type { SidebarItem } from '../models/Validation';

const store = useStrategusStore();
const { statusFor } = useValidation();

interface DesignSection {
  id: string;
  key: SidebarItem;
  title: string;
  component: unknown;
}

const designSections = computed<DesignSection[]>(() => [
  { id: 'sec-setup', key: 'setup', title: 'Setup', component: StudySetupPanel },
  { id: 'sec-cohorts', key: 'cohorts', title: 'Cohorts', component: CohortsPanel },
  { id: 'sec-comparisons', key: 'comparisons', title: 'Comparisons', component: ComparisonsPanel },
  { id: 'sec-outcomes', key: 'outcomes', title: 'Outcomes & Negative Controls', component: OutcomesPanel },
  { id: 'sec-tar', key: 'tar', title: 'Time-at-Risk', component: TimeAtRiskPanel },
]);

</script>

<style scoped>
.study-section {
  margin-block: 16px;
  scroll-margin-top: 24px;
}
</style>
