<template>
  <div>
    <!-- Page header -->
    <div class="text-overline text-medium-emphasis">
      Export
    </div>
    <div style="width: 28px; height: 2px; background: var(--atlas-color-accent); margin-bottom: 8px" />
    <div class="d-flex align-start justify-space-between mb-4">
      <div>
        <h1 class="text-h4 font-weight-light text-primary mb-1">
          Review &amp; Export
        </h1>
        <p class="text-body-2 text-medium-emphasis">
          Validate your analysis specification and export it as JSON for Strategus execution.
        </p>
      </div>
      <div class="d-flex gap-2 mt-1">
        <AtlasButton
          variant="tonal"
          size="sm"
          prepend-icon="mdi-content-copy"
          @click="copyJson"
        >
          Copy JSON
        </AtlasButton>
        <AtlasButton
          variant="tonal"
          tone="primary"
          size="sm"
          prepend-icon="mdi-download"
          :disabled="!validation.canExport.value"
          @click="downloadJson"
        >
          Export JSON
        </AtlasButton>
        <AtlasButton size="sm" :disabled="!allValid" @click="exportPackage">Export package</AtlasButton>
      </div>
    </div>

    <p role="alert" v-if="packageError">{{ packageError }}</p>
    <!-- Validation card -->
    <AtlasCard
      variant="outlined"
      class="mb-4"
      padding="none"
    >
      <div class="card-title-row pa-4 pb-2">
        <AtlasIcon
          :color="allValid ? 'success' : 'warning'"
          class="mr-2"
        >
          {{ allValid ? 'mdi-check-circle' : 'mdi-alert-circle' }}
        </AtlasIcon>
        <span class="text-subtitle-1 font-weight-medium">Validation</span>
        <AtlasSpacer />
        <AtlasChip
          :tone="allValid ? 'success' : 'warning'"
          size="sm"
        >
          {{ allValid ? 'All checks passed' : 'Issues found' }}
        </AtlasChip>
      </div>

      <AtlasList class="pa-0">
        <AtlasDivider />
        <AtlasListItem
          v-for="check in validationChecks"
          :key="check.key"
          :title="check.label"
          :subtitle="check.result.message"
        >
          <template #prepend>
            <AtlasIcon
              :color="check.result.status === 'valid' ? 'success' : check.result.status === 'error' ? 'error' : 'warning'"
              size="small"
              class="mr-1"
            >
              {{ check.result.status === 'valid' ? 'mdi-check-circle-outline' : 'mdi-alert-outline' }}
            </AtlasIcon>
          </template>
        </AtlasListItem>
      </AtlasList>
    </AtlasCard>

    <!-- JSON Preview card -->
    <AtlasCard
      variant="outlined"
      padding="none"
    >
      <div class="card-title-row pa-4 pb-2">
        <AtlasIcon class="mr-2">
          mdi-code-json
        </AtlasIcon>
        <span class="text-subtitle-1 font-weight-medium">JSON Preview</span>
        <AtlasSpacer />
        <AtlasButton
          variant="ghost"
          size="sm"
          :prepend-icon="fullscreen ? 'mdi-fullscreen-exit' : 'mdi-fullscreen'"
          @click="fullscreen = !fullscreen"
        >
          {{ fullscreen ? 'Collapse' : 'Full screen' }}
        </AtlasButton>
      </div>
      <AtlasDivider />
      <div
        class="json-preview-wrapper"
        :style="{ maxHeight: fullscreen ? '80vh' : '300px' }"
      >
        <pre class="json-preview">{{ jsonPreview }}</pre>
      </div>
    </AtlasCard>

    <!-- Result snackbar -->
    <AtlasSnackbar
      v-model="snackbar"
      :timeout="2000"
      severity="success"
      location="bottom"
      closable
    >
      <AtlasIcon class="mr-2">
        mdi-check
      </AtlasIcon>
      {{ snackbarMessage }}
    </AtlasSnackbar>
  </div>
</template>

<script setup lang="ts">
import { downloadPackage } from '../services/studyPackage';
import { computed, ref } from 'vue';
import { AtlasButton, AtlasCard, AtlasDivider, AtlasIcon, AtlasSpacer, AtlasChip, AtlasList, AtlasListItem, AtlasSnackbar } from '@ohdsi/atlas-ui';
import { useStrategusStore } from '../store/useStrategusStore';
import { useValidation } from '../store/validation';
import { serializeSpec } from '../services/SpecSerializer';

const store = useStrategusStore();
const validation = useValidation();

const fullscreen = ref(false);
const snackbar = ref(false);
const snackbarMessage = ref('JSON copied to clipboard');

const spec = computed(() => serializeSpec(store));
const jsonPreview = computed(() => JSON.stringify(spec.value, null, 2));

const validationChecks = computed(() => [
  { key: 'setup', label: 'Study name', result: validation.statusFor('setup') },
  { key: 'cohorts', label: 'Cohort definitions', result: validation.statusFor('cohorts') },
  { key: 'comparisons', label: 'Comparisons', result: validation.statusFor('comparisons') },
  { key: 'outcomes', label: 'Outcomes', result: validation.statusFor('outcomes') },
  { key: 'tar', label: 'Time-at-risk', result: validation.statusFor('tar') },
]);

const allValid = computed(() => validation.canExport.value);

const packageError = ref('');
async function exportPackage() {
  packageError.value = '';
  try {
    await downloadPackage(spec.value);
  } catch (e) {
    packageError.value = e instanceof Error ? e.message : String(e);
  }
}

async function copyJson() {
  try {
    await navigator.clipboard.writeText(jsonPreview.value);
    snackbarMessage.value = 'JSON copied to clipboard';
    snackbar.value = true;
  } catch {
    // Fallback: select a textarea
    const el = document.createElement('textarea');
    el.value = jsonPreview.value;
    document.body.appendChild(el);
    el.select();
    document.execCommand('copy');
    document.body.removeChild(el);
    snackbarMessage.value = 'JSON copied to clipboard';
    snackbar.value = true;
  }
}

function downloadJson() {
  const blob = new Blob([jsonPreview.value], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'analysisSpecification.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
</script>

<style scoped>
.json-preview-wrapper {
  overflow-y: auto;
  transition: max-height 0.25s ease;
}

.json-preview {
  margin: 0;
  padding: 16px;
  background: rgb(var(--v-theme-on-surface));
  color: rgb(var(--v-theme-surface));
  font-family: 'JetBrains Mono', 'Fira Code', 'Cascadia Code', monospace;
  font-size: 12px;
  line-height: 1.6;
  overflow-x: auto;
  white-space: pre;
}

.card-title-row {
  display: flex;
  align-items: center;
}
</style>
