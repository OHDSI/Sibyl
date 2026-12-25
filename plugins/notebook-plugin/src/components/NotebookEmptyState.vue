<template>
  <div class="notebook-empty">
    <AtlasIcon icon="mdi-file-plus-outline" size="48" class="notebook-empty__icon" aria-hidden="true" />
    <p class="notebook-empty__title">
      {{ props.hasNotebooks ? 'Select a notebook to get started' : 'No notebooks yet' }}
    </p>
    <p class="notebook-empty__subtitle">
      {{ props.hasNotebooks
        ? 'Choose one from the dropdown above or create a new one'
        : 'Create your first notebook to start writing code and analysis' }}
    </p>
    <div class="notebook-empty__actions">
      <AtlasButton variant="primary" @click="emit('create')">Create Notebook</AtlasButton>
      <AtlasButton variant="secondary" @click="emit('import')">Import .ipynb</AtlasButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import { AtlasButton, AtlasIcon } from '@ohdsi/atlas-ui'

const props = defineProps<{ hasNotebooks: boolean }>()
const emit = defineEmits<{ (e: 'create'): void; (e: 'import'): void }>()
</script>

<style scoped>
.notebook-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 20px;
  width: 100%;
  max-width: 640px;
  padding: 64px clamp(16px, 6vw, 64px);
  text-align: center;
  border: 2px dashed rgb(var(--v-theme-outline-variant));
  border-radius: 16px;
  background: rgb(var(--v-theme-surface));
}
.notebook-empty__icon {
  display: flex;
  color: rgb(var(--v-theme-primary));
  opacity: 0.35;
}
.notebook-empty__title {
  margin: 0;
  font-size: 1.25rem;
  font-weight: 600;
  color: rgb(var(--v-theme-primary));
}
.notebook-empty__subtitle {
  margin: 0;
  max-width: 400px;
  font-size: 0.9375rem;
  line-height: 1.6;
  color: rgb(var(--v-theme-on-surface-variant));
}
.notebook-empty__actions {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 12px;
}
</style>
