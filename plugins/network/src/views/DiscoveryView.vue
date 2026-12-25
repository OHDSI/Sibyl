<template>
  <section class="mt-6">
    <h2 class="text-h6">Cohort discovery</h2>
    <p>Enable scheduled polling only for datasets approved under this site's disclosure policy.</p>
    <AtlasButton variant="ghost" :disabled="busy" @click="load()">Refresh discovery</AtlasButton>
    <AtlasAlert v-if="failed" severity="danger">Could not verify discovery settings. Refresh before making further changes.</AtlasAlert>
    <div v-for="item in store.schedules" :key="item.datasetId" class="mt-3">
      <h3>{{ item.datasetId }} · {{ item.enabled === null ? 'Unknown' : item.enabled ? 'Enabled' : 'Disabled' }}</h3>
      <p>Last poll {{ item.lastPoll || 'unavailable' }} · {{ item.taskStatus || 'No task status' }}</p>
      <AtlasAlert v-if="item.error" severity="warning">{{ item.error }}</AtlasAlert>
      <AtlasButton :disabled="busy || failed || item.enabled === null" @click="load(item)">
        {{ item.enabled ? 'Disable' : 'Enable' }} polling
      </AtlasButton>
    </div>
  </section>
</template>
<script setup lang="ts">
import { ref } from 'vue';
import { AtlasAlert, AtlasButton } from '@ohdsi/atlas-ui';
import type { Discovery } from '../store/networkExecution';
import { useNetworkStore } from '../store/useNetworkStore';

const store = useNetworkStore();
const busy = ref(false);
const failed = ref(false);
async function load(item?: Discovery) {
  busy.value = true;
  failed.value = false;
  try {
    if (item) await store.toggleDiscovery(item);
    else await store.loadDiscovery();
  } catch { failed.value = true; }
  finally { busy.value = false; }
}
void load();
</script>
