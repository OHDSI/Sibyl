<template>
  <div class="network-app-body">
    <AtlasPageShell class="sibyl-section-heading" hero compact
      eyebrow="OHDSI · Network"
      :title="isConfig ? 'Configuration' : 'Network'"
      :subtitle="isConfig
        ? 'Register and manage this site’s connection to the research network.'
        : 'Run federated network studies against this site and track your submissions.'"
    />
    <!-- No in-plugin login: access is gated by the trex session, and all API
         calls go through the network-api function proxy, which attaches the
         site's machine token server-side. -->
    <RegisterSiteView v-if="isConfig" />
    <template v-else>
      <AtlasProgressLinear v-if="loading" indeterminate aria-label="Loading studies" />
      <AtlasAlert v-else-if="failed" severity="danger" variant="tonal" role="alert">
        Could not load network studies.
        <AtlasButton class="ml-2" variant="ghost" @click="load">Retry</AtlasButton>
      </AtlasAlert>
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
import RegisterSiteView from './views/RegisterSiteView.vue';

const props = withDefaults(defineProps<{ section?: 'main' | 'configuration' }>(), {
  section: 'main',
});
const isConfig = computed(() => props.section === 'configuration');

// Both study actions need the same catalog. Keep submission history available
// even if the catalog is unavailable, and expose one retry for both actions.
const store = useNetworkStore();
const loading = ref(false);
const failed = ref(false);
async function load() {
  loading.value = true;
  failed.value = false;
  try {
    await store.loadStudies();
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
