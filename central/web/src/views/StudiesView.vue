<template>
  <div>
    <div class="d-flex align-center mb-4">
      <h1 class="text-h5">Studies</h1>
      <AtlasSpacer />
      <NewStudyDialog @created="refresh" />
    </div>
    <AtlasCard padding="none" class="overflow-hidden">
      <AtlasDataTable
        caption="Studies"
        :headers="headers"
        :items="store.studies"
        item-value="studyId"
        :items-per-page="-1"
        hide-default-footer
        disable-sort
      >
        <template #item.status="{ item }">
          <AtlasChip :tone="item.status === 'published' ? 'success' : 'neutral'">{{ item.status }}</AtlasChip>
        </template>
        <template #item.actions="{ item }">
          <AtlasButton v-if="item.status === 'draft'" size="sm" @click="publish(item.studyId)">Publish</AtlasButton>
          <AtlasButton v-if="item.status === 'published'" size="sm" variant="ghost" @click="archive(item.studyId)">
            Archive
          </AtlasButton>
        </template>
      </AtlasDataTable>
    </AtlasCard>
  </div>
</template>

<script setup lang="ts">
import { AtlasButton, AtlasCard, AtlasChip, AtlasDataTable, AtlasSpacer } from '@ohdsi/atlas-ui';
import { onMounted } from 'vue';
import { useStudiesStore } from '../stores/studies';
import NewStudyDialog from '../components/NewStudyDialog.vue';

const headers = [
  { key: 'name', title: 'Name' },
  { key: 'version', title: 'Version' },
  { key: 'status', title: 'Status' },
  { key: 'actions', title: 'Actions', align: 'end' as const },
];

const store = useStudiesStore();
function refresh() {
  void store.fetchAll();
}
function publish(id: string) {
  void store.publish(id);
}
function archive(id: string) {
  void store.archive(id);
}
onMounted(refresh);
</script>
