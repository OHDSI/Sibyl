<template>
  <AtlasDialog
    :model-value="modelValue"
    eyebrow="COHORT"
    title="Select Cohort from Atlas"
    :max-width="700"
    @close="$emit('update:modelValue', false)"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <AtlasTextField
      v-model="search"
      prepend-icon="mdi-magnify"
      label="Search cohorts"
      class="mb-3"
    />

    <AtlasAlert
      v-if="selectError"
      severity="danger"
      variant="tonal"
      class="mb-3"
      data-test="select-error"
    >
      {{ selectError }}
    </AtlasAlert>

    <AtlasDataTable
      v-if="cohorts.length > 0"
      caption="Available cohorts"
      :headers="headers"
      :items="filteredCohorts"
      item-value="cohortId"
      :items-per-page="-1"
      hide-default-footer
      hover
      no-data-text="No matching cohorts"
      @click:row="onRowClick"
    >
      <template #item.cohortName="{ item }">
        <AtlasButton
          class="text-none"
          variant="ghost"
          tone="primary"
          @click.stop="selectCohort(item)"
        >
          {{ item.cohortName }}
        </AtlasButton>
      </template>
      <template #item.subjectCount="{ item }">
        <AtlasProgressCircular
          v-if="selectingId === item.cohortId"
          indeterminate
          color="primary"
          size="16"
        />
        <template v-else>{{ item.subjectCount?.toLocaleString() ?? '—' }}</template>
      </template>
    </AtlasDataTable>

    <div
      v-else-if="loading"
      class="text-center py-6"
    >
      <AtlasProgressCircular
        indeterminate
        color="primary"
        size="32"
      />
      <div class="text-body-2 text-medium-emphasis mt-2">
        Loading cohorts from Atlas...
      </div>
    </div>

    <!-- Manual entry fallback: paste a cohort definition JSON -->
    <div v-else>
      <AtlasAlert
        severity="info"
        variant="tonal"
        class="mb-3"
      >
        Could not load cohorts from Atlas. Paste a cohort definition JSON to add one manually —
        its name and id are read from the JSON.
      </AtlasAlert>
      <AtlasAlert
        v-if="manualError"
        severity="danger"
        variant="tonal"
        class="mb-3"
        data-test="manual-error"
      >
        {{ manualError }}
      </AtlasAlert>
      <AtlasTextField
        label="Cohort definition JSON"
        multiline
        v-model="manualJson"
        class="manual-json"
        :rows="8"
        spellcheck="false"
        placeholder='{ "id": 1, "name": "New users of drug X", "expression": { ... } }'
        data-test="manual-json"
      />
      <AtlasTextField
        v-model="manualName"
        label="Name (optional — overrides the name in the JSON)"
        class="my-3"
        data-test="manual-name"
      />
      <AtlasButton
        variant="primary"
        :disabled="!manualJson.trim()"
        data-test="manual-add"
        @click="selectManual"
      >
        Add
      </AtlasButton>
    </div>

    <template #actions>
      <AtlasButton
        variant="ghost"
        @click="$emit('update:modelValue', false)"
      >
        Cancel
      </AtlasButton>
    </template>
  </AtlasDialog>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { AtlasDataTable, AtlasDialog, AtlasButton, AtlasTextField, AtlasProgressCircular, AtlasAlert } from '@ohdsi/atlas-ui';
import { parseManualCohort } from '../services/parseManualCohort';
import { fetchCohortDefinitionList, fetchCohortDefinitionExpression } from '../api/webapiClient';

interface AtlasCohort {
  cohortId: number;
  cohortName: string;
  subjectCount: number | null;
  cohortDefinition: string;
}

/** WebAPI list entries carry no expression; it is fetched lazily on select. */
interface PickerCohort extends AtlasCohort {
  expressionPending?: boolean;
}

const headers = [
  { title: 'ID', key: 'cohortId', width: 80, sortable: false },
  { title: 'Name', key: 'cohortName', sortable: false },
  { title: 'Subjects', key: 'subjectCount', align: 'end' as const, width: 100, sortable: false },
];

function onRowClick(_event: MouseEvent, { item }: { item: PickerCohort }) {
  return selectCohort(item);
}

const props = defineProps<{
  modelValue: boolean;
  messageBus?: { request: <TReq, TRes>(type: string, payload: TReq) => Promise<TRes> };
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  select: [cohort: AtlasCohort];
}>();

const search = ref('');
const loading = ref(false);
const cohorts = ref<PickerCohort[]>([]);
const selectingId = ref<number | null>(null);
const selectError = ref<string | null>(null);
const manualJson = ref('');
const manualName = ref('');
const manualError = ref<string | null>(null);
let manualFallbackId = 1;

const filteredCohorts = computed(() => {
  if (!search.value) return cohorts.value;
  const q = search.value.toLowerCase();
  return cohorts.value.filter(
    (c) => c.cohortName.toLowerCase().includes(q) || String(c.cohortId).includes(q)
  );
});

onMounted(async () => {
  loading.value = true;
  try {
    // Preferred source: the host's messageBus (trexsql-native hosts serve
    // cohorts directly). Fall through to WebAPI when it throws or is empty.
    if (props.messageBus) {
      try {
        const result = await props.messageBus.request<unknown, AtlasCohort[]>('data:request', { resource: 'cohorts' });
        if (Array.isArray(result) && result.length > 0) {
          cohorts.value = result;
          return;
        }
      } catch {
        // host doesn't support this message type — try WebAPI next
      }
    }
    const list = await fetchCohortDefinitionList();
    cohorts.value = list.map((item) => ({
      cohortId: item.id,
      cohortName: item.name,
      subjectCount: null,
      cohortDefinition: '',
      expressionPending: true,
    }));
  } catch {
    // WebAPI also unavailable — the manual-JSON fallback renders below
  } finally {
    loading.value = false;
  }
});

async function selectCohort(cohort: PickerCohort) {
  if (selectingId.value !== null) return;
  if (cohort.expressionPending) {
    selectingId.value = cohort.cohortId;
    selectError.value = null;
    try {
      cohort.cohortDefinition = await fetchCohortDefinitionExpression(cohort.cohortId);
      cohort.expressionPending = false;
    } catch {
      selectError.value = `Could not load the definition for "${cohort.cohortName}" from Atlas.`;
      return;
    } finally {
      selectingId.value = null;
    }
  }
  emit('select', {
    cohortId: cohort.cohortId,
    cohortName: cohort.cohortName,
    subjectCount: cohort.subjectCount,
    cohortDefinition: cohort.cohortDefinition,
  });
  emit('update:modelValue', false);
}

function selectManual() {
  const result = parseManualCohort(manualJson.value, manualName.value, manualFallbackId);
  if (!result.ok) {
    manualError.value = result.error;
    return;
  }
  // Advance the fallback id only when we actually had to use it (no id in JSON).
  if (typeof JSON.parse(manualJson.value)?.id !== 'number') manualFallbackId++;
  manualError.value = null;
  emit('select', result.cohort);
  emit('update:modelValue', false);
  manualJson.value = '';
  manualName.value = '';
}
</script>

<style scoped>
.manual-json :deep(textarea) {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
}
</style>
