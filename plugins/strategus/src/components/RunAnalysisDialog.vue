<template>
  <AtlasDialog
    :model-value="open"
    eyebrow="RUN"
    title="Run analysis"
    :max-width="400"
    @close="$emit('close')"
    @update:model-value="val => { if (!val) $emit('close') }"
  >
    <AtlasAlert v-if="error" severity="danger" class="mb-3" data-test="error">
      {{ error }}
    </AtlasAlert>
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
    <template #actions>
      <AtlasButton
        variant="ghost"
        @click="$emit('close')"
      >
        Cancel
      </AtlasButton>
      <AtlasButton
        data-test="run"
        :loading="busy"
        :disabled="!cdmSchema || !envName || busy"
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
import type { HadesEnv } from '../api/types';

const props = defineProps<{ open: boolean; spec: unknown }>();
const emit = defineEmits<{ close: []; submitted: [jobId: string] }>();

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
    if (!o) return;
    try {
      envs.value = await client.listEnvs();
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e);
    }
  },
  { immediate: true }
);

async function submit(): Promise<void> {
  busy.value = true;
  error.value = null;
  try {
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
