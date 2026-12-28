<template>
  <nav class="sidebar-nav" aria-label="Study editor">
    <!-- Back to studies button -->
    <AtlasButton
      class="sidebar-nav__back text-none"
      variant="ghost"
      size="sm"
      icon="mdi-arrow-left"
      @click="handleBack"
    >
      All Studies
    </AtlasButton>

    <p v-if="saveError" role="alert">{{ saveError }}</p>
    <!-- Header -->
    <div class="sidebar-nav__header">
      <div class="sidebar-nav__study-name text-truncate">
        {{ store.studyName.trim() || 'Untitled Study' }}
      </div>
      <AtlasSaveStatus :state="saveState" :label="saveLabel" :saved-at="studiesStore.lastSavedAt" :timestamp="timestamp" />
    </div>

    <AtlasUnsavedChangesDialog :model-value="showDialog" title="Discard unsaved changes?"
      stay-label="Stay" discard-label="Discard changes" @cancel="cancelLeave" @discard="confirmLeave">
      Give this study a name and save it before leaving to keep your changes.
    </AtlasUnsavedChangesDialog>
    <div class="sidebar-nav__body">
      <SidebarItem icon="mdi-view-dashboard-outline" label="Study summary" panel="overview" />
      <!-- Study Design section -->
      <SidebarItem
        icon="mdi-pencil-ruler"
        label="Study Design"
        panel="study"
      />
      <div class="sidebar-nav__anchors">
        <AtlasButton
          v-for="anchor in designAnchors"
          :key="anchor.id"
          variant="ghost"
          size="xs"
          :aria-label="anchor.label"
          :aria-description="anchor.message"
          class="sidebar-nav__anchor text-none"
          @click="goAnchor(anchor.id)"
        >
          <span class="sidebar-nav__anchor-label">· {{ anchor.label }}</span>
          <AtlasTooltip
            :text="anchor.message"
            location="right"
            :open-delay="200"
          >
            <template #activator="{ props: tipProps }">
              <AtlasIcon
                v-bind="tipProps"
                :icon="anchor.icon"
                :color="anchor.color"
                size="12"
                class="ml-auto"
              />
            </template>
          </AtlasTooltip>
        </AtlasButton>
      </div>

      <!-- Modules section — same combined page, scrolls to the modules block -->
      <SidebarItem
        icon="mdi-puzzle-outline"
        label="Modules"
        panel="modules"
        scroll-to="sec-modules"
      />
      <div class="sidebar-nav__anchors">
        <div
          v-for="anchor in moduleAnchors"
          :key="anchor.id"
          class="sidebar-nav__anchor-row"
        >
          <AtlasButton
            variant="ghost"
            size="xs"
            :aria-label="anchor.label"
            :aria-description="anchor.enabled ? anchor.message : undefined"
            class="sidebar-nav__anchor text-none"
            @click="goAnchor(anchor.id)"
          >
            <span class="sidebar-nav__anchor-label">· {{ anchor.label }}</span>
            <AtlasTooltip
              v-if="anchor.enabled"
              :text="anchor.message"
              location="right"
              :open-delay="200"
            >
              <template #activator="{ props: tipProps }">
                <AtlasIcon
                  v-bind="tipProps"
                  :icon="anchor.icon"
                  :color="anchor.color"
                  size="12"
                />
              </template>
            </AtlasTooltip>
          </AtlasButton>
          <AtlasSwitch
            :model-value="anchor.enabled"
            :aria-label="anchor.label"
            hide-details
            class="sidebar-nav__anchor-toggle"
            @update:model-value="store.toggleModule(anchor.moduleName as never)"
          />
        </div>
      </div>

      <!-- Spacer pushes Export to bottom -->
      <div class="sidebar-nav__spacer" />

      <!-- Export -->
      <SidebarItem
        icon="mdi-export-variant"
        label="Export"
        panel="export"
      />
    </div>

    <!-- Persistent Save / Delete / Run action bar, visible on every editor panel -->
    <SidebarActions />
  </nav>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { AtlasSaveStatus, AtlasUnsavedChangesDialog, useLeaveConfirmation, AtlasButton, AtlasIcon, AtlasTooltip, AtlasSwitch } from '@ohdsi/atlas-ui';
import { useStrategusStore } from '../store/useStrategusStore';
import { useStudiesStore } from '../store/useStudiesStore';
import { useValidation } from '../store/validation';
import SidebarItem from './SidebarItem.vue';
import SidebarActions from './SidebarActions.vue';
import type { SidebarItem as SidebarItemType, ValidationStatus } from '../models/Validation';

const store = useStrategusStore();
const studiesStore = useStudiesStore();
const { statusFor } = useValidation();

const ANCHOR_ICON: Record<ValidationStatus, string> = {
  valid: 'mdi-check-circle',
  warning: 'mdi-alert-circle',
  error: 'mdi-close-circle',
  neutral: 'mdi-circle-outline',
};
const ANCHOR_COLOR: Record<ValidationStatus, string> = {
  valid: 'success',
  warning: 'warning',
  error: 'error',
  neutral: 'grey-lighten-1',
};

interface DesignAnchor {
  id: string;
  label: string;
  key: SidebarItemType;
  icon: string;
  color: string;
  message: string;
}

interface ModuleAnchor extends DesignAnchor {
  isModule: true;
  moduleName: string;
  enabled: boolean;
}

const designAnchors = computed<DesignAnchor[]>(() => {
  const defs: Array<{ id: string; label: string; key: SidebarItemType }> = [
    { id: 'sec-setup', label: 'Setup', key: 'setup' },
    { id: 'sec-cohorts', label: 'Cohorts', key: 'cohorts' },
    { id: 'sec-comparisons', label: 'Comparisons', key: 'comparisons' },
    { id: 'sec-outcomes', label: 'Outcomes & negative controls', key: 'outcomes' },
    { id: 'sec-tar', label: 'Time-at-Risk', key: 'tar' },
  ];
  return defs.map(d => {
    const result = statusFor(d.key);
    return {
      ...d,
      icon: ANCHOR_ICON[result.status],
      color: ANCHOR_COLOR[result.status],
      message: result.message,
    };
  });
});

const moduleAnchors = computed<ModuleAnchor[]>(() => {
  const defs: Array<{ id: string; label: string; key: SidebarItemType; moduleName: string }> = [
    { id: 'sec-cohortDiagnostics', label: 'Cohort Diagnostics', key: 'cohortDiagnostics', moduleName: 'CohortDiagnostics' },
    { id: 'sec-characterization', label: 'Characterization', key: 'characterization', moduleName: 'Characterization' },
    { id: 'sec-cohortIncidence', label: 'Incidence', key: 'cohortIncidence', moduleName: 'CohortIncidence' },
    { id: 'sec-cohortMethod', label: 'Cohort Method', key: 'cohortMethod', moduleName: 'CohortMethod' },
    { id: 'sec-sccs', label: 'SCCS', key: 'sccs', moduleName: 'SCCS' },
    { id: 'sec-plp', label: 'Prediction', key: 'plp', moduleName: 'PLP' },
    { id: 'sec-plpValidation', label: 'PLP Validation', key: 'plpValidation', moduleName: 'PLPValidation' },
    { id: 'sec-treatmentPatterns', label: 'Treatment Patterns', key: 'treatmentPatterns', moduleName: 'TreatmentPatterns' },
    { id: 'sec-evidenceSynthesis', label: 'Evidence Synthesis', key: 'evidenceSynthesis', moduleName: 'EvidenceSynthesis' },
  ];
  return defs.map(d => {
    const enabled = store.isModuleEnabled(d.moduleName as Parameters<typeof store.isModuleEnabled>[0]);
    const result = statusFor(d.key);
    return {
      ...d,
      isModule: true as const,
      enabled,
      icon: ANCHOR_ICON[result.status],
      color: ANCHOR_COLOR[result.status],
      message: result.message,
    };
  });
});

const DESIGN_ANCHOR_IDS = ['sec-setup', 'sec-cohorts', 'sec-comparisons', 'sec-outcomes', 'sec-tar'];

function goAnchor(anchorId: string) {
  // Design anchors live on 'study' panel; module anchors on 'modules' panel
  const targetPanel = DESIGN_ANCHOR_IDS.includes(anchorId) ? 'study' : 'modules';
  if (store.activePanel !== targetPanel) {
    store.activePanel = targetPanel;
    setTimeout(() => scrollTo(anchorId), 50);
  } else {
    scrollTo(anchorId);
  }
}

function scrollTo(anchorId: string) {
  document.getElementById(anchorId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

const saveError = ref('');
const { showDialog, canLeave, cancelLeave, confirmLeave } = useLeaveConfirmation(() => studiesStore.dirty);
const saveState = computed(() => studiesStore.saving ? 'saving' : studiesStore.dirty || !studiesStore.currentRowId ? 'unsaved' : 'saved');
const saveLabel = computed(() => ({ saving: 'Saving…', saved: 'Saved', unsaved: 'Unsaved changes' })[saveState.value]);
const timestamp = computed(() => {
  if (!studiesStore.lastSavedAt) return undefined;
  const date = new Date(studiesStore.lastSavedAt);
  if (Number.isNaN(date.getTime())) return undefined;
  return 'Last saved ' + date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
});
async function handleBack(): Promise<void> {
  // Only persist if the study already exists on the server or the user gave
  // it a name — an untitled, never-saved study shouldn't be created on Back.
  // An unchanged saved study is skipped so its updatedAt doesn't move.
  if (studiesStore.currentRowId || store.studyName.trim()) {
    try {
      await studiesStore.saveIfChanged();
    } catch (e) {
      saveError.value = e instanceof Error ? e.message : String(e);
      return;
    }
  } else if (!canLeave(() => studiesStore.closeEditor())) return;
  studiesStore.closeEditor();
}
</script>

<style scoped>
.sidebar-nav {
  width: 240px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: rgb(var(--v-theme-surface));
  border-right: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  overflow: hidden;
}

.sidebar-nav__back {
  align-self: flex-start;
  flex-shrink: 0;
}

.sidebar-nav__header {
  padding: 8px 12px 10px;
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.06);
  flex-shrink: 0;
}

.sidebar-nav__study-name {
  font-size: 14px;
  font-weight: 600;
  color: rgba(var(--v-theme-on-surface), 0.87);
}

.sidebar-nav__draft-badge {
  margin-top: 2px;
  letter-spacing: 0.08em;
}

.sidebar-nav__body {
  flex: 1;
  overflow-y: auto;
  padding: 8px 6px;
  display: flex;
  flex-direction: column;
}

.sidebar-nav__group-label {
  padding: 4px 12px 2px;
  font-size: 10px;
  letter-spacing: 0.1em;
}

.sidebar-nav__spacer {
  flex: 1;
}

.sidebar-nav__anchors {
  flex-shrink: 0;
  padding: 0 0 2px;
}

.sidebar-nav__anchor {
  height: auto;
  min-height: 30px;
  grid-template-columns: auto minmax(0, 1fr) auto;
  width: 100%;
  padding-inline: 24px 12px;
  text-align: left;
  font-size: 12px;
  letter-spacing: normal;
}
.sidebar-nav__anchor :deep(.v-btn__content) {
  width: 100%;
  gap: 6px;
  min-width: 0;
}
.sidebar-nav__anchor-label {
  flex: 1;
  white-space: normal;
  line-height: 1.25;
}
.sidebar-nav__anchor-row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 0;
}
.sidebar-nav__anchor-row .sidebar-nav__anchor {
  height: auto;
  min-height: 30px;
  flex: 1;
  min-width: 0;
  padding-right: 4px;
}
.sidebar-nav__anchor-toggle {
  transform: scale(0.7);
  transform-origin: center right;
  margin-right: 4px;
  flex-shrink: 0;
}
/* Vuetify's switch reserves a tall control + a details row; collapse both so a
   module row is only as tall as its text, not ~40px. */
.sidebar-nav__anchor-toggle :deep(.v-input__control),
.sidebar-nav__anchor-toggle :deep(.v-selection-control) {
  min-height: 22px;
}
.sidebar-nav__anchor-toggle :deep(.v-selection-control__wrapper) {
  height: 22px;
}
</style>
