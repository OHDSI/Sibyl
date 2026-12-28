<template>
  <div class="notebook-header">
    <div class="notebook-header__title">
      <AtlasSelect
        class="notebook-header__picker"
        label="Notebook"
        hide-details
        :model-value="props.activeId"
        :items="pickerItems"
        item-title="title"
        item-value="value"
        @update:model-value="(v) => emit('select', v as string)"
      />
      <AtlasIconButton
        v-if="props.activeId && !props.readOnly"
        icon="mdi-pencil"
        ariaLabel="Rename"
        size="sm"
        @click="emit('rename')"
      />
      <AtlasChip v-if="props.readOnly" size="sm">Read-only</AtlasChip>
      <AtlasChip v-if="props.dirty" tone="warning" size="sm">Unsaved</AtlasChip>
    </div>

    <div class="notebook-header__actions">
      <AtlasButton variant="secondary" :disabled="!props.activeId" @click="emit('export')">Export</AtlasButton>
      <AtlasButton variant="secondary" :disabled="!props.hasResults" @click="emit('download')">Download outputs</AtlasButton>
      <AtlasButton variant="secondary" @click="emit('import')">Import</AtlasButton>
      <AtlasButton variant="secondary" @click="emit('create')">New</AtlasButton>
      <AtlasButton
        variant="secondary"
        :disabled="!props.activeId || !props.canSave"
        @click="emit('save')"
      >{{ props.readOnly ? 'Save as copy' : 'Save' }}</AtlasButton>
      <AtlasButton
        tone="danger"
        variant="secondary"
        :disabled="!props.activeId || props.readOnly"
        @click="emit('delete')"
      >Delete</AtlasButton>
      <SyncFromRemoteButton
        :notebook-id="props.activeId"
        @synced="emit('synced')"
        @feedback="(t, m) => emit('feedback', t, m)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
// A notebook the user does not own is read-only (the server enforces this with
// row-level security). Its Save becomes "Save as copy", and rename and delete
// are unavailable.
import { computed } from 'vue'
import { AtlasSelect, AtlasButton, AtlasIconButton, AtlasChip } from '@ohdsi/atlas-ui'
import SyncFromRemoteButton from './SyncFromRemoteButton.vue'
import type { NotebookSummary } from '../api/types'

const props = defineProps<{
  notebooks: NotebookSummary[]
  activeId: string | null
  canSave: boolean
  hasResults?: boolean
  dirty?: boolean
  readOnly?: boolean
}>()

const emit = defineEmits<{
  (e: 'select', id: string): void
  (e: 'create'): void
  (e: 'save'): void
  (e: 'rename'): void
  (e: 'delete'): void
  (e: 'import'): void
  (e: 'export'): void
  (e: 'download'): void
  (e: 'synced'): void
  (e: 'feedback', type: 'success' | 'error' | 'warning', message: string): void
}>()

const pickerItems = computed(() =>
  props.notebooks.map((n) => ({ title: n.name, value: n.rowId })),
)
</script>

<style scoped>
.notebook-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 0 14px;
  margin-bottom: 16px;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant, 221, 227, 237));
}
.notebook-header__title {
  flex: 1 1 270px;
  flex-wrap: wrap;
  display: flex;
  align-items: center;
  gap: 4px;
}
.notebook-header__picker {
  flex: 1 1 240px;
  min-width: 160px;
  max-width: 320px;
}
.notebook-header__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
}
</style>
