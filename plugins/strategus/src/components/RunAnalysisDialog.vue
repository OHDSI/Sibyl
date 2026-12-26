<template>
  <AtlasDialog
    :model-value="open"
    eyebrow="RUN"
    title="Run analysis"
    :max-width="650"
    @close="$emit('close')"
    @update:model-value="val => { if (!val) $emit('close') }"
  >
    <AtlasAlert v-if="error" severity="danger" class="mb-3" data-test="error">
      {{ error }}
    </AtlasAlert>
    <p v-if="!mode" role="status">Checking available execution methods…</p>
    <div v-if="mode === 'legacy'">
    <AtlasTextField v-model="cdmSchema" label="CDM schema" required data-test="cdm" />
    <AtlasSelect
      v-model="envName"
      label="R environment"
      :items="envs"
      item-title="envName"
      item-value="envName"
      required
      data-test="env"
    />
    <AtlasTextField v-model="name" label="Run name (optional)" data-test="name" />
    </div>
    <template v-else-if="mode">
      <AtlasSelect v-if="mode === 'prefect'" v-model="dataset" label="Run on a site dataset"
        :items="datasets" item-title="name" item-value="id" />
      <h3 class="mb-2">Run outside Sibyl</h3>
      <p>1. Download the study package. Copy site.example.json to site.yml outside the archive.
        Configure your site, JDBC driver and credential environment variables.</p>
      <AtlasButton class="my-3" :loading="busy" @click="download">Download study.zip</AtlasButton>
      <p v-if="revision" role="status">Revision {{ revision.slice(0, 12) }}</p>
      <p>2. Choose a runner and execute the package.</p>
      <AtlasSelect v-model="runner" label="Runner" :items="Object.keys(commands)" />
      <pre style="white-space: pre-wrap; overflow-wrap: anywhere">{{ commands[runner] }}</pre>
      <p class="mt-3">3. Open Studies → Results and import results.zip.
        If returning in a different browser, register study.zip first.</p>
    </template>
    <template #actions>
      <AtlasButton
        variant="ghost"
        @click="$emit('close')"
      >
        {{ mode === 'designer' ? 'Close' : 'Cancel' }}
      </AtlasButton>
      <AtlasButton
        v-if="mode && mode !== 'designer'"
        data-test="run"
        :loading="busy"
        :disabled="busy || (mode === 'legacy' ? !cdmSchema || !envName : !dataset)"
        @click="submit"
      >
        Run
      </AtlasButton>
    </template>
  </AtlasDialog>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { AtlasDialog, AtlasButton, AtlasAlert, AtlasTextField, AtlasSelect } from '@ohdsi/atlas-ui';
import { HadesClient, defaultBase } from '../api/hadesClient';
import { executionClient, studyRevision, type Capabilities } from '../../../../packages/study-package/src/index.ts';
import { runKey } from '../../../../packages/study-package/src/browser.ts';
import { downloadPackage } from '../services/studyPackage';
import { useStudiesStore } from '../store/useStudiesStore';
import { hostAuthHeaders } from '../api/authToken';
import type { HadesEnv } from '../api/types';

const props = defineProps<{ open: boolean; spec: unknown }>();
const emit = defineEmits<{ close: []; submitted: [jobId: string] }>();

const studies = useStudiesStore();
const execution = executionClient(hostAuthHeaders);
const mode = ref<Capabilities['mode']>();
const datasets = ref<Capabilities['datasets']>([]);
const dataset = ref('');
const environment = ref('default');
const revision = ref('');
const commands: Record<string, string> = {
  CLI: 'sibyl-runner run study.zip --config site.yml --output results.zip',
  RStudio: "SibylRunner::runStudy('study.zip', 'site.yml', 'results.zip')",
  Docker: 'docker run --rm -e CDM_USER -e CDM_PASSWORD -v "$PWD:/study:ro" -v "$PWD:/site:ro" -v "$PWD/output:/output" sibyl-runner:local run /study/study.zip --config /site/site.yml --output /output/results.zip',
};
const runner = ref('CLI');
let requestKey = '';
let previousInput = '';
let generation = 0;
const client = new HadesClient(defaultBase());
const envs = ref<HadesEnv[]>([]);
const cdmSchema = ref('');
const envName = ref('');
const name = ref('');
const busy = ref(false);
const error = ref<string | null>(null);

watch(
  () => props.open,
  async (o) => {
    const current = ++generation;
    if (!o) return;
    error.value = null;
    mode.value = undefined;
    revision.value = dataset.value = requestKey = '';
    try {
      const caps = await execution.capabilities();
      if (generation !== current) return;
      mode.value = caps.mode;
      datasets.value = caps.datasets;
      environment.value = caps.environmentSha256 || 'default';
      if (caps.mode === 'legacy') envs.value = await client.listEnvs();
    } catch (e) {
      if (generation !== current) return;
      mode.value ??= 'designer';
      error.value = e instanceof Error ? e.message : String(e);
    }
  },
  { immediate: true }
);

async function download() {
  busy.value = true;
  error.value = null;
  try {
    revision.value = await downloadPackage(props.spec);
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}

async function submit(): Promise<void> {
  busy.value = true;
  error.value = null;
  try {
    if (mode.value === 'prefect') {
      const spec = JSON.parse(JSON.stringify(props.spec));
      await studies.saveIfChanged();
      if (!studies.currentRowId) throw Error('Save this study before starting a run');
      const reference = await studyRevision(studies.currentRowId, spec);
      const input = JSON.stringify([reference, dataset.value]);
      if (previousInput !== input || !requestKey) requestKey = crypto.randomUUID();
      previousInput = input;
      const run = await execution.start({ ...reference, spec, datasetId: dataset.value,
        environment: environment.value, idempotencyKey: requestKey });
      if (run.status === 'queued' && run.error) {
        localStorage.setItem(runKey, run.id);
        error.value = 'Run ' + run.id + ' is queued. The worker is unavailable. Retry this request or download the package.';
        return;
      }
      emit('submitted', run.id);
      return;
    }
    const jobId = await client.execute({
      spec: props.spec,
      cdmSchema: cdmSchema.value,
      envName: envName.value,
      name: name.value || undefined,
    });
    emit('submitted', jobId);
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}
</script>
