<template>
  <section>
    <h2 class="text-h6 mb-3">Network study</h2>
    <AtlasSelect v-model="studyId" label="Study" :disabled="busy" :items="items" item-title="title" item-value="value" />
    <template v-if="study">
      <p>Download the study ZIP, configure your site and run
        <code>sibyl-runner run study.zip --config site.yml --network --output results.zip</code>.</p>
      <AtlasButton :disabled="busy" class="my-3" @click="download">Download study ZIP</AtlasButton>
      <template v-if="managed">
        <h3>Run locally with Prefect</h3>
        <AtlasSelect v-model="datasetId" :disabled="busy" label="Dataset" :items="store.capabilities.datasets"
          item-title="name" item-value="id" />
        <AtlasButton :disabled="busy || !datasetId" @click="start">Start run</AtlasButton>
        <AtlasButton variant="ghost" :disabled="busy" @click="refresh">Refresh runs</AtlasButton>
        <div v-for="run in runs" :key="run.id" class="my-3">
          {{ run.datasetId }} · {{ run.status }} · {{ run.createdAt }} {{ run.error }}
          <AtlasButton v-if="run.status === 'completed'" :disabled="busy" @click="prepare(run)">Review results</AtlasButton>
          <AtlasButton v-if="['failed','cancelled'].includes(run.status)" :disabled="busy"
            @click="change(run, 'retry')">Retry run</AtlasButton>
          <AtlasButton v-if="['queued','running'].includes(run.status)" :disabled="busy"
            @click="change(run, 'cancel')">Cancel run</AtlasButton>
        </div>
      </template>
      <h3 class="mt-5">Return results</h3>
      <p>Choose a results ZIP containing results/results.db.gz. Validation takes place in this browser.</p>
      <input ref="picker" type="file" accept=".zip" aria-label="Results ZIP" hidden @change="selectFile" />
      <AtlasButton variant="ghost" class="my-3" :disabled="busy" @click="picker?.click()">Choose results ZIP</AtlasButton>
      <span class="mr-3" aria-live="polite">{{ file?.name }}</span>
      <AtlasButton :disabled="busy || !file" @click="prepare(file!)">Validate ZIP</AtlasButton>
      <section v-if="store.review" class="mt-4">
        <h3>Local disclosure review</h3>
        <p>{{ study.name }} · {{ store.review.datasetId }} · {{ store.review.runId }}</p>
        <p class="digest">results.db.gz · {{ store.review.payload.size }} bytes · SHA-256 {{ store.review.digest }}</p>
        <AtlasButton variant="ghost" @click="save(store.review.payload, 'results.db.gz')">Inspect database</AtlasButton>
        <AtlasCheckbox v-model="approved" :disabled="busy" class="my-3"
          label="I reviewed the database for disclosure risk and approve sending it to Central." />
        <AtlasButton :disabled="!approved || busy" @click="submit">Submit reviewed results</AtlasButton>
      </section>
    </template>
    <AtlasAlert v-if="error" severity="danger" role="alert" class="mt-3">{{ error }}</AtlasAlert>
    <AtlasAlert v-if="message" severity="success" class="mt-3">{{ message }}</AtlasAlert>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { AtlasAlert, AtlasButton, AtlasCheckbox, AtlasSelect } from '@ohdsi/atlas-ui';
import type { Run } from '../../../../packages/study-package/src/index.ts';
import { useNetworkStore } from '../store/useNetworkStore';

const store = useNetworkStore();
const studyId = ref(store.studies[0]?.studyId);
const datasetId = ref(store.capabilities.datasets[0]?.id);
const study = computed(() => store.studies.find(s => s.studyId === studyId.value));
const items = computed(() => store.studies.map(s => ({ title: s.name + ' (' + s.version + ')', value: s.studyId })));
const managed = computed(() => store.capabilities.mode === 'prefect');
const runs = computed(() => store.runs.filter(r => r.studyId === studyId.value));
const busy = ref(false);
const error = ref('');
const message = ref('');
const picker = ref<HTMLInputElement>();
const file = ref<File>();
function selectFile(event: Event) {
  const input = event.target as HTMLInputElement;
  file.value = input.files?.[0];
  input.value = '';
}
const approved = ref(false);

function clear() {
  store.review = undefined;
  approved.value = false;
  message.value = error.value = '';
}
watch([studyId, datasetId, file], clear, { flush: 'sync' });
watch(studyId, () => { file.value = undefined; });
async function perform(failure: string, action: () => Promise<void>) {
  busy.value = true;
  message.value = error.value = '';
  try { await action(); }
  catch { error.value = failure; }
  finally { busy.value = false; }
}
function save(blob: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
const download = () => perform('Could not prepare the study. Check its cohort definitions and lockfile.', async () => {
  save((await store.studyPackage(study.value!)).blob, 'study.zip');
});
const start = () => perform('Could not start. Check the dataset and worker lockfile or run manually.',
  () => store.startNetworkStudy(study.value!, datasetId.value!));
const refresh = () => perform('Could not load runs. Try refreshing again.', store.refreshRuns);
const change = (run: Run, action: 'cancel' | 'retry') => perform('Could not update the run. Refresh its status.',
  () => store.changeRun(run, action));
function prepare(source: Blob | Run) {
  clear();
  return perform('Check the study revision, execution environment, checksums and database payload.',
    () => store.prepareReturn(study.value!, source));
}
const submit = () => perform('Could not submit. Retry to resume this upload.', async () => {
  const result = await store.submitReviewed(approved.value);
  file.value = undefined;
  clear();
  message.value = 'Submitted version ' + result.version + '.';
});
if (managed.value) void refresh();
</script>

<style scoped>
.digest { overflow-wrap: anywhere; }
</style>
