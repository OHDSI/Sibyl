<template>
  <div class="notebook-fields">
    <div>
      <AtlasTextField
        v-model="name"
        label="Notebook Title"
        placeholder="Enter a title"
        hide-details="auto"
        autofocus
      />
      <div v-if="duplicate" role="alert" class="notebook-fields__error">
        A notebook with this name already exists.
      </div>
    </div>
    <slot />
  </div>
</template>

<script setup lang="ts">
import { AtlasTextField } from '@ohdsi/atlas-ui'

defineProps<{ duplicate: boolean }>()
const name = defineModel<string>({ required: true })
</script>

<style scoped>
.notebook-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 20px;
}

.notebook-fields__error {
  margin-top: 6px;
  font-size: 12px;
  color: rgb(var(--v-theme-error, 211, 47, 47));
}
</style>
