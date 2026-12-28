<template>
  <div class="studies-section-body">
    <AtlasPageShell class="sibyl-section-heading" hero compact eyebrow="OHDSI · Studies" title="Overview" subtitle="Studies and notebooks running against this site's local data">
    <template #actions>
      <input ref="packageInput" type="file" aria-label="Import a study copy" accept=".zip"
        style="display:none" @change="importPackage" />
      <AtlasButton variant="ghost" :loading="importing" @click="packageInput?.click()">Import study copy</AtlasButton>
      <AtlasButton
        variant="ghost"
        icon="mdi-notebook-plus-outline"
        @click="navigate('/plugins/notebook-plugin/?new=1')"
      >
        New Notebook
      </AtlasButton>
      <AtlasButton
        variant="primary"
        icon="mdi-flask-plus-outline"
        @click="navigate('/plugins/strategus-plugin/?new=1')"
      >
        New Study
      </AtlasButton>
    </template>
    </AtlasPageShell>

    <AtlasAlert v-if="error" severity="danger" class="mb-4">{{ error }}</AtlasAlert>

    <AtlasDataTable
      :headers="headers"
      :items="items"
      :loading="loading"
      item-value="id"
    >
      <template #item.type="{ item }">{{ item.type === 'Strategus' ? 'Study Builder' : item.type }}</template>
      <template #item.name="{ item }">
        <AtlasButton
          variant="ghost"
          tone="primary"
          class="study-name text-none"
          @click="open(item)"
        >
          {{ item.name }}
        </AtlasButton>
      </template>
      <template #item.updatedAt="{ item }">{{ formatDate(item.updatedAt) }}</template>
      <template #no-data>No local studies or notebooks yet</template>
    </AtlasDataTable>
  </div>
</template>

<script setup lang="ts">
import { ref, inject, onMounted } from 'vue';
import { AtlasPageShell, AtlasDataTable, AtlasAlert, AtlasButton } from '@ohdsi/atlas-ui';
import '../../../atlas/embedded-header.css';
import { registerStudy } from '../../../../packages/study-package/src/browser.ts';
import { readStudy } from '../../../../packages/study-package/src/index.ts';
import { createStudyCopy, listLocalItems, type LocalItem } from '../data/local';
import type { StudiesHostCtx } from '../main';

const hostCtx = inject<StudiesHostCtx>('studiesHostCtx');

const items = ref<LocalItem[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);

// Navigation goes through the host message bus (not window.location, which
// 404s under the /atlas/ base) so the SPA router applies the correct base.
function navigate(path: string): void {
  hostCtx?.messageBus.send('navigation:request', { path });
}

const headers = [
  { title: 'Name', key: 'name' },
  { title: 'Type', key: 'type' },
  { title: 'Updated', key: 'updatedAt' },
];

function formatDate(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString();
}

async function reload(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    items.value = await listLocalItems();
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    loading.value = false;
  }
}

const packageInput = ref<HTMLInputElement>();
const importing = ref(false);
async function importPackage(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  importing.value = true;
  error.value = null;
  try {
    const { manifest, spec } = await readStudy(file);
    registerStudy(manifest);
    const id = await createStudyCopy(manifest.name, spec);
    navigate('/plugins/strategus-plugin/?study=' + encodeURIComponent(id));
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    importing.value = false;
  }
}

function open(item: LocalItem): void {
  navigate(item.route);
}

onMounted(reload);
</script>

<style scoped>
.studies-section-body { padding: 20px 24px; }
</style>
