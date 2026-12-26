<template>
  <div class="pa-6">
    <AtlasPageShell hero compact eyebrow="OHDSI · Studies" title="Executions">
      <template #actions>
        <AtlasButton :loading="busy" @click="refresh">Refresh</AtlasButton>
      </template>
    </AtlasPageShell>
    <AtlasAlert v-if="error" severity="danger" class="mb-4">{{ error }}</AtlasAlert>
    <p v-if="mode === 'designer'">Run a downloaded study package at your site and return the archive in Results.</p>
    <section v-if="selected" class="mb-5" aria-label="Run details">
      <h3>Run {{ selected.id }}</h3>
      <p role="status">{{ selected.datasetId }} · {{ selected.status }} {{ selected.currentModule }}</p>
      <p v-if="selected.revision">Revision {{ selected.revision }}</p>
      <p v-if="selected.error">{{ selected.error }}</p>
      <div class="d-flex flex-wrap ga-2 my-2">
        <AtlasButton variant="ghost" :disabled="busy" @click="action('logs')">View logs</AtlasButton>
        <template v-if="mode !== 'legacy'">
          <AtlasButton v-if="['running','queued'].includes(selected.status)" :disabled="busy" @click="action('cancel')">Cancel run</AtlasButton>
          <AtlasButton v-if="['cancelled','failed'].includes(selected.status)" :disabled="busy" @click="action('retry')">Retry</AtlasButton>
          <AtlasButton v-if="['completed','imported'].includes(selected.status)" :disabled="busy" @click="action('results')">Download results</AtlasButton>
        </template>
      </div>
      <pre v-if="logs" style="white-space: pre-wrap">{{ logs }}</pre>
    </section>
    <AtlasDataTable :items="runs" :headers="headers" item-value="id" :loading="busy">
      <template #item.id="{ item }">
        <AtlasButton variant="ghost" :disabled="busy" @click="open(item.id)">{{ item.id }}</AtlasButton>
      </template>
      <template #no-data>No executions found</template>
    </AtlasDataTable>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { AtlasAlert, AtlasButton, AtlasDataTable, AtlasPageShell } from '@ohdsi/atlas-ui';
import { runKey } from '../../../../packages/study-package/src/browser.ts';
import type { Capabilities, Run } from '../../../../packages/study-package/src/index.ts';
import { execution, legacyJobs, legacyJob, type LegacyJob } from '../api/execution';

type Entry = Pick<Run, 'id' | 'status' | 'datasetId' | 'error'> & Partial<Run> & { currentModule?: string };
const headers = [
  { title: 'Run', key: 'id' }, { title: 'Study', key: 'studyId' },
  { title: 'Dataset', key: 'datasetId' }, { title: 'Status', key: 'status' }, { title: 'Updated', key: 'updatedAt' },
];
const runs = ref<Entry[]>([]);
const mode = ref<Capabilities['mode']>();
const selected = ref<Entry>();
const error = ref('');
const logs = ref('');
const busy = ref(false);
let timer: ReturnType<typeof setTimeout>;
let disposed = false;
const entry = (job: LegacyJob): Entry => ({
  id: job.jobId, status: job.status.toLowerCase(), datasetId: job.databaseName,
  error: job.errorMessage, currentModule: job.currentModule,
});

async function perform(task: () => Promise<void>) {
  clearTimeout(timer);
  busy.value = true;
  error.value = '';
  try {
    await task();
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
    if (!disposed && selected.value && ['queued','running','publishing','cancelling'].includes(selected.value.status)) {
      timer = setTimeout(refresh, 5000);
    }
  }
}
function select(run: Entry) {
  selected.value = run;
  runs.value = [run, ...runs.value.filter(r => r.id !== run.id)];
}
function remember(id: string) {
  const url = new URL(location.href);
  if (url.hash.startsWith('#/')) {
    const [route, query] = url.hash.split('?');
    const params = new URLSearchParams(query);
    params.set('runId', id);
    url.hash = route + '?' + params;
  } else url.searchParams.set('runId', id);
  history.replaceState(history.state, '', url);
  localStorage.setItem(runKey, id);
  logs.value = '';
}
function open(id: string) {
  remember(id);
  selected.value = undefined;
  refresh();
}
function refresh() {
  return perform(async () => {
    mode.value = (await execution.capabilities()).mode;
    const legacy = mode.value === 'legacy';
    runs.value = legacy ? (await legacyJobs()).map(entry) : await execution.runs();
    const query = location.hash.startsWith('#/') ? location.hash.split('?')[1] : location.search;
    const id = new URLSearchParams(query).get('runId') || localStorage.getItem(runKey);
    if (id) select(legacy ? entry(await legacyJob(id)) : await execution.run(id));
  });
}
function action(kind: 'cancel' | 'retry' | 'logs' | 'results') {
  const id = selected.value!.id;
  return perform(async () => {
    if (kind === 'logs') {
      const lines = mode.value === 'legacy' ? (await legacyJob(id)).logTail : (await execution.logs(id)).logs;
      logs.value = lines?.join('\n') || 'No log entries';
    } else if (kind === 'results') {
      const link = document.createElement('a');
      link.download = 'results.zip';
      link.href = URL.createObjectURL(await execution.results(id));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } else {
      const result = await execution[kind](id);
      select(result);
      if (result.id !== id) remember(result.id);
    }
  });
}
onMounted(refresh);
onUnmounted(() => { disposed = true; clearTimeout(timer); });
</script>
