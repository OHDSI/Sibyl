<template>
  <AtlasButton icon="mdi-plus" @click="open = true">New study</AtlasButton>
  <AtlasDialog v-model="open" title="New study" :persistent="busy" :show-close="!busy">
    <AtlasTextField v-model="name" label="Name" />
    <AtlasTextField v-model="version" label="Version" />
    <AtlasTextField v-model="description" label="Description" multiline variant="outlined" :rows="2" />
    <!-- Atlas UI has no file picker. Keep native File objects for the signed PUT requests. -->
    <v-file-input v-model="strategus" label="strategus.json" accept=".json" variant="outlined" density="compact"
      prepend-icon="" prepend-inner-icon="mdi-paperclip" />
    <v-file-input v-model="renvLock" label="renv.lock" variant="outlined" density="compact"
      prepend-icon="" prepend-inner-icon="mdi-paperclip" />
    <template #actions>
      <AtlasButton :loading="busy" :disabled="!canSubmit" @click="submit">Create draft</AtlasButton>
    </template>
  </AtlasDialog>
</template>

<script setup lang="ts">
import { AtlasButton, AtlasDialog, AtlasTextField } from '@ohdsi/atlas-ui';
import { ref, computed } from 'vue';
import { useStudiesStore } from '../stores/studies';

const emit = defineEmits<{ created: [] }>();
const store = useStudiesStore();
const open = ref(false);
const busy = ref(false);
const name = ref('');
const version = ref('1.0.0');
const description = ref('');
const strategus = ref<File | File[] | null>(null);
const renvLock = ref<File | File[] | null>(null);

const one = (f: File | File[] | null): File | null => (Array.isArray(f) ? f[0] ?? null : f);
const canSubmit = computed(() => !!name.value && !!one(strategus.value) && !!one(renvLock.value));

async function submit() {
  const s = one(strategus.value);
  const r = one(renvLock.value);
  if (!s || !r) return;
  busy.value = true;
  try {
    await store.createWithUploads(
      { name: name.value, description: description.value, version: version.value },
      s,
      r,
    );
    emit('created');
    open.value = false;
  } finally {
    busy.value = false;
  }
}
</script>
