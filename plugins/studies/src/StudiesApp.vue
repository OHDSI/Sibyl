<template>
  <!-- Boxed sidebar layout: Overview / Network / Results list. Hidden (not
       unmounted) while a result is open full-screen so its state is preserved. -->
  <div v-show="!openResultId" class="studies-fill">
    <StudiesLayout>
      <div v-show="section === 'overview'" class="studies-section studies-section--scroll">
        <LocalTab />
      </div>
      <div
        v-if="networkEnabled && visited.has('network')"
        v-show="section === 'network'"
        class="studies-section studies-section--scroll"
      >
        <NetworkTab />
      </div>
      <ExecutionsTab v-if="section === 'executions'" class="studies-section studies-section--scroll" />
      <div v-show="section === 'results'" class="studies-section studies-section--scroll">
        <ResultsTab />
      </div>
      <div
        v-if="networkEnabled && visited.has('configuration')"
        v-show="section === 'configuration'"
        class="studies-section studies-section--scroll"
      >
        <NetworkTab section="configuration" />
      </div>
    </StudiesLayout>
  </div>

  <!-- Full-screen result viewer. The Results viewer is a full application, so it
       takes over the whole canvas below the top nav. Keyed by id so opening a
       different result mounts a fresh viewer (fresh WebR session). The embedded
       viewer hides its own library + back; the pill below returns to the list. -->
  <div v-if="openResultId" class="studies-results-full">
    <AtlasButton
      class="studies-results-full__back text-none"
      variant="secondary"
      size="sm"
      icon="mdi-arrow-left"
      @click="closeResult"
    >
      Results
    </AtlasButton>
    <PluginEmbed
      :key="openResultId"
      plugin-id="results-viewer"
      :parcel-props="{ embedded: true, openResultId }"
    />
  </div>
</template>

<script lang="ts">
export type StudiesSection = 'overview' | 'network' | 'executions' | 'results' | 'configuration';
</script>

<script setup lang="ts">
import { ref, reactive, provide, inject, watch, onMounted, onUnmounted } from 'vue';
import { AtlasButton } from '@ohdsi/atlas-ui';
import StudiesLayout from './components/StudiesLayout.vue';
import PluginEmbed from './components/PluginEmbed.vue';
import LocalTab from './views/LocalTab.vue';
import NetworkTab from './views/NetworkTab.vue';
import ResultsTab from './views/ResultsTab.vue';
import ExecutionsTab from './views/ExecutionsTab.vue';
import { networkEnabled } from './config';

const query = location.hash.startsWith('#/') ? location.hash.split('?')[1] : location.search;
const section = ref<StudiesSection>(new URLSearchParams(query).has('runId') ? 'executions' : 'overview');
provide('studiesSection', section);

// Set by the Results list to open a result full-screen; cleared to return.
const openResultId = ref<string | null>(null);
provide('studiesOpenResult', openResultId);

// Lazily mount Network on first visit, then keep it alive across switches.
const visited = reactive(new Set<StudiesSection>(['overview']));
watch(section, (s) => visited.add(s), { immediate: true });

// If the host turns Network off while one of its sections is open, fall back.
watch(networkEnabled, (on) => {
  if (!on && (section.value === 'network' || section.value === 'configuration')) {
    section.value = 'overview';
  }
});

function closeResult(): void {
  openResultId.value = null;
}

// The embedded viewer hands Back navigation to us over the shared host message
// bus (it doesn't own the list). Return to the boxed Results list.
type Bus = { subscribe?: (ch: string, cb: (p: unknown) => void) => (() => void) | void };
const hostCtx = inject<{ messageBus?: Bus }>('studiesHostCtx');
let unsubscribe: (() => void) | void;
onMounted(() => {
  unsubscribe = hostCtx?.messageBus?.subscribe?.('results-viewer:back', closeResult);
});
onUnmounted(() => unsubscribe?.());
</script>

<style scoped>
.studies-fill {
  height: calc(100vh - 60px);
}
.studies-section {
  flex: 1;
  min-height: 0;
}
.studies-section--scroll {
  overflow-y: auto;
}

/* Full-bleed Results takeover — the whole viewport below the top nav. */
.studies-results-full {
  position: relative;
  width: 100%;
  height: calc(100vh - 60px);
  overflow: hidden;
  background: rgb(var(--v-theme-surface));
}
.studies-results-full__back {
  position: absolute;
  top: 44px;
  left: 64px;
  /* Above the Results viewer's own loading overlay (z-index 200) so it stays
     reachable while WebR is booting. */
  z-index: 300;
  background: rgb(var(--v-theme-surface));
}
.studies-fill :deep(.study-name) {
  height: auto;
  min-height: 36px;
  padding: 4px 0;
  white-space: normal;
  text-align: left;
  letter-spacing: normal;
}
</style>
