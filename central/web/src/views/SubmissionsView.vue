<template>
  <div>
    <h1 class="text-h5 mb-4">Submissions</h1>
    <AtlasTextField
      v-model="studyId"
      label="Study ID"
      append-icon="mdi-magnify"
      @click:append-inner="load"
      @keyup.enter="load"
    />
    <AtlasCard v-if="store.items.length" padding="none" class="overflow-hidden">
      <AtlasDataTable
        caption="Submissions"
        :headers="headers"
        :items="store.items"
        :item-value="submissionId"
        :items-per-page="-1"
        hide-default-footer
        disable-sort
      >
        <template #item.status="{ item }">
          <AtlasChip :tone="item.status === 'complete' ? 'success' : item.status === 'failed' ? 'danger' : 'warning'">
            {{ item.status }}
          </AtlasChip>
        </template>
        <template #item.files="{ item }">{{ item.files.length }}</template>
        <template #item.actions="{ item }">
          <AtlasButton size="sm" variant="ghost" @click="download(item)">Download</AtlasButton>
        </template>
      </AtlasDataTable>
    </AtlasCard>
  </div>
</template>

<script setup lang="ts">
import { AtlasButton, AtlasCard, AtlasChip, AtlasDataTable, AtlasTextField } from '@ohdsi/atlas-ui';
import { ref } from 'vue';
import type { Submission } from '@central/shared';
import { useSubmissionsStore, submissionId } from '../stores/submissions';

const headers = [
  { key: 'siteId', title: 'Site' },
  { key: 'version', title: 'Version' },
  { key: 'status', title: 'Status' },
  { key: 'files', title: 'Files' },
  { key: 'actions', title: 'Actions', align: 'end' as const },
];

const store = useSubmissionsStore();
const studyId = ref('');

function load() {
  if (studyId.value) void store.fetchByStudy(studyId.value);
}
async function download(s: Submission) {
  const urls = await store.downloadUrls(submissionId(s));
  for (const u of urls) window.open(u.url, '_blank');
}
</script>
