<template>
  <div class="network-app-body">
    <AtlasPageShell class="sibyl-section-heading" hero compact
      eyebrow="OHDSI · Network"
      :title="isConfig ? 'Configuration' : 'Network'"
      :subtitle="isConfig
        ? 'Register and manage this site’s connection to the research network.'
        : 'Run federated network studies against this site and track your submissions.'"
    />
    <!-- The host session gates local execution and the Central machine proxy. -->
    <AtlasAlert v-if="unavailable" severity="warning">Execution service unavailable. You can still exchange study and result ZIPs manually.</AtlasAlert>
    <template v-if="isConfig">
      <RegisterSiteView />
      <DiscoveryView v-if="store.capabilities.discovery" />
    </template>
    <template v-else>
      <AtlasProgressLinear v-if="loading" indeterminate aria-label="Loading studies" />
      <AtlasAlert v-else-if="failed" severity="danger" variant="tonal" role="alert">
        Could not load network studies.
        <AtlasButton class="ml-2" variant="ghost" @click="load">Retry</AtlasButton>
      </AtlasAlert>
      <ExecutionView v-else-if="store.capabilities.mode !== 'legacy'" />
      <template v-else>
        <StudiesToExecuteView />
        <AtlasDivider class="network-app__divider" />
        <SubmitResultsView />
      </template>
      <AtlasDivider class="network-app__divider" />
      <MySubmissionsView />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useNetworkStore } from './store/useNetworkStore';
import { AtlasPageShell, AtlasDivider, AtlasProgressLinear, AtlasAlert, AtlasButton } from '@ohdsi/atlas-ui';
import '../../atlas/embedded-header.css';
import StudiesToExecuteView from './views/StudiesToExecuteView.vue';
import SubmitResultsView from './views/SubmitResultsView.vue';
import MySubmissionsView from './views/MySubmissionsView.vue';
import DiscoveryView from './views/DiscoveryView.vue';
import ExecutionView from './views/ExecutionView.vue';
import RegisterSiteView from './views/RegisterSiteView.vue';

const props = withDefaults(defineProps<{ section?: 'main' | 'configuration' }>(), {
  section: 'main',
});
const isConfig = computed(() => props.section === 'configuration');

// Both study actions need the same catalog. Keep submission history available
// even if the catalog is unavailable, and expose one retry for both actions.
const store = useNetworkStore();
const unavailable = ref(false);
const ready = store.loadCapabilities().catch(() => { unavailable.value = true; });
const loading = ref(false);
const failed = ref(false);
async function load() {
  loading.value = true;
  failed.value = false;
  try {
    await Promise.all([ready, store.loadStudies()]);
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}

watch(isConfig, config => {
  if (!config && !loading.value) void load();
}, { immediate: true });
</script>

<style scoped>
.network-app__divider {
  margin: 28px 0;
}
.network-app-body {
  padding: 20px 24px;
}
</style>
