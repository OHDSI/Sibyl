<template>
  <div class="sidebar-actions">
    <AtlasActionToolbar overflow-label="More study actions">
      <template #actions>
        <AtlasButton size="sm" :loading="saving" :disabled="!store.studyName.trim()" @click="onSave">Save</AtlasButton>
        <AtlasButton size="sm" variant="secondary" :disabled="!validation.canExport.value" @click="runOpen = true">Run</AtlasButton>
      </template>
      <template #overflow>
        <AtlasList>
          <AtlasListItem @click="fileInput?.click()">Import JSON</AtlasListItem>
          <AtlasListItem v-if="canSubmitToNetwork" @click="submitOpen = true">Submit</AtlasListItem>
          <AtlasListItem class="text-error" :aria-disabled="!studies.currentRowId" :disabled="!studies.currentRowId" @click="confirmOpen = true">Delete study</AtlasListItem>
        </AtlasList>
      </template>
    </AtlasActionToolbar>
    <AtlasFileInput ref="fileInput" accept=".json" aria-label="Import JSON analysis specification file" hidden @change="handleFileImport" />
    <AtlasUnsavedChangesDialog :model-value="!!pendingImport" title="Replace the study design?"
      stay-label="Cancel" discard-label="Replace design" @cancel="pendingImport = null" @discard="applyImport">
      This replaces the current configuration, including any unsaved edits. Your study name and dates will be kept.
    </AtlasUnsavedChangesDialog>
    <AtlasSnackbar v-model="importError" :timeout="4000" severity="danger" :text="importErrorMessage" />
    <span class="sidebar-actions__state" :class="{ 'is-error': stateError }">{{ stateText }}</span>
    <RunAnalysisDialog :open="runOpen" :spec="spec" @close="runOpen = false" @submitted="onRun" />
    <SubmitToNetworkDialog :open="submitOpen" @close="submitOpen = false" @submitted="onNetworkSubmitted" />
    <AtlasSnackbar v-model="snack" :timeout="3000" :text="snackText" severity="success" location="bottom" />
    <AtlasDialog :model-value="confirmOpen" eyebrow="DELETE" title="Delete study" :max-width="420"
      @close="confirmOpen=false" @update:model-value="(v:boolean)=>{ if(!v) confirmOpen=false }">
      <p class="text-body-2">Delete this study? It is soft-deleted on the server and can be restored by an admin.</p>
      <template #actions>
        <AtlasButton variant="ghost" @click="confirmOpen=false">Cancel</AtlasButton>
        <AtlasButton tone="danger" :loading="deleting" @click="onDelete">Delete</AtlasButton>
      </template>
    </AtlasDialog>
  </div>
</template>
<script setup lang="ts">
import { runKey } from '../../../../packages/study-package/src/browser.ts';
import { ref, computed, onMounted, watch } from 'vue';
import { importSpec } from '../services/SpecDeserializer';
import type { AnalysisSpecification } from '../models/AnalysisSpec';
import { AtlasFileInput, AtlasUnsavedChangesDialog, AtlasActionToolbar, AtlasList, AtlasListItem, AtlasButton, AtlasDialog, AtlasSnackbar } from '@ohdsi/atlas-ui';
import RunAnalysisDialog from './RunAnalysisDialog.vue';
import SubmitToNetworkDialog from './SubmitToNetworkDialog.vue';
import { useStrategusStore } from '../store/useStrategusStore';
import { useStudiesStore } from '../store/useStudiesStore';
import { useValidation } from '../store/validation';
import { serializeSpec } from '../services/SpecSerializer';
import { isNetworkActive, isCoordinatorConfigured } from '../api/networkClient';

const store = useStrategusStore();
const studies = useStudiesStore();
const validation = useValidation();
const spec = computed(() => serializeSpec(store as unknown as Parameters<typeof serializeSpec>[0]));
const saving = ref(false), deleting = ref(false), stateError = ref(false);
const snack = ref(false), snackText = ref('');
const runOpen = ref(false), submitOpen = ref(false), confirmOpen = ref(false);
// Submit is only shown once a network is configured, this site is an active
// member, AND network-api has a coordinator credential path central will
// actually accept for the publish call — both probes fail closed (false) so
// an unconfigured/local deployment never shows an action that would just
// error. See networkClient.isCoordinatorConfigured for why the coordinator
// probe reports false everywhere today.
const networkActive = ref(false);
const coordinatorConfigured = ref(false);
const canSubmitToNetwork = computed(() => networkActive.value && coordinatorConfigured.value);
onMounted(async () => {
  [networkActive.value, coordinatorConfigured.value] = await Promise.all([
    isNetworkActive(),
    isCoordinatorConfigured(),
  ]);
});

// The persisted state is derived from the store's currentRowId so it agrees with the
// sidebar header badge and is correct on open without needing a Save click. A transient
// message (save timestamp, or an error) overrides it after an explicit action.
const savedState = computed(() => (studies.currentRowId && !studies.dirty ? 'Saved' : 'Unsaved'));
const transient = ref<string | null>(null);
const stateText = computed(() => transient.value ?? savedState.value);

watch(() => studies.dirty, dirty => { if (dirty) transient.value = null; });

async function onSave() {
  saving.value = true; stateError.value = false; transient.value = null;
  try { await studies.saveCurrent(); transient.value = 'Saved · ' + new Date().toLocaleTimeString(); }
  catch (e) { stateError.value = true; transient.value = e instanceof Error ? e.message : String(e); }
  finally { saving.value = false; }
}
async function onDelete() {
  deleting.value = true; stateError.value = false;
  try { await studies.deleteCurrent(); confirmOpen.value = false; }
  catch (e) { stateError.value = true; transient.value = e instanceof Error ? e.message : String(e); }
  finally { deleting.value = false; }
}
function onRun(id: string) {
  runOpen.value = false;
  snackText.value = 'Run ' + id + ' started. Track in Studies → Executions';
  snack.value = true;
  localStorage.setItem(runKey, id);
}
function onNetworkSubmitted() {
  submitOpen.value = false;
  snackText.value = 'Submitted to network';
  snack.value = true;
}
const fileInput = ref<{ click(): void } | null>(null);
const importError = ref(false);
const importErrorMessage = ref('');
const pendingImport = ref<AnalysisSpecification | null>(null);

function applyImport() {
  if (!pendingImport.value) return;
  try {
    importSpec(pendingImport.value, store);
  } catch {
    importErrorMessage.value = 'Unrecognized study specification.';
    importError.value = true;
  } finally {
    pendingImport.value = null;
  }
}

async function handleFileImport(event: Event) {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file) return;
  target.value = '';
  try {
    const spec = JSON.parse(await file.text());
    if (!Array.isArray(spec?.sharedResources) || !Array.isArray(spec?.moduleSpecifications)) {
      throw Error('Invalid study specification');
    }
    pendingImport.value = spec;
  } catch {
    importErrorMessage.value = 'Could not read a study specification from this JSON file.';
    importError.value = true;
  }
}
</script>
<style scoped>
.sidebar-actions { padding: 8px 10px; border-top: 1px solid rgba(var(--v-theme-on-surface), .06); display:flex; flex-direction:column; gap:6px; }
.sidebar-actions__state { font-size:11px; color: rgba(var(--v-theme-on-surface), .5); }
.sidebar-actions__state.is-error { color:rgb(var(--v-theme-error)); }
</style>
