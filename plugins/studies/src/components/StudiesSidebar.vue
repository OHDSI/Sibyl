<template>
  <nav class="studies-sidebar" aria-label="Studies">
    <div class="studies-sidebar__header">
      <div class="studies-sidebar__title">Studies</div>
    </div>
    <div class="studies-sidebar__body">
      <AtlasButton
        v-for="it in items"
        :key="it.key"
        :variant="section === it.key ? 'tonal' : 'ghost'"
        :aria-current="section === it.key ? 'page' : undefined"
        :icon="it.icon"
        class="studies-sidebar__item text-none"
        :class="{ 'is-active': section === it.key, 'mt-auto': it.key === 'configuration' }"
        @click="section = it.key"
      >
        {{ it.label }}
      </AtlasButton>
    </div>
  </nav>
</template>

<script setup lang="ts">
import { computed, inject, type Ref } from 'vue';
import { AtlasButton } from '@ohdsi/atlas-ui';
import type { StudiesSection } from '../StudiesApp.vue';
import { networkEnabled } from '../config';

// Shared active-section ref provided by StudiesApp.
const section = inject<Ref<StudiesSection>>('studiesSection')!;

type Item = { key: StudiesSection; label: string; icon: string };

// Network and Configuration only appear when the host enables them (see config.ts).
const items = computed<Item[]>(() => [
  { key: 'overview', label: 'Overview', icon: 'mdi-view-dashboard-outline' },
  ...(networkEnabled.value ? [{ key: 'network' as const, label: 'Network', icon: 'mdi-earth' }] : []),
  { key: 'executions', label: 'Executions', icon: 'mdi-play-circle-outline' },
  { key: 'results', label: 'Results', icon: 'mdi-chart-box-outline' },
  ...(networkEnabled.value ? [{ key: 'configuration' as const, label: 'Configuration', icon: 'mdi-cog-outline' }] : []),
]);
</script>

<style scoped>
.studies-sidebar {
  width: 220px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: rgb(var(--v-theme-surface));
  border-right: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  overflow: hidden;
}
.studies-sidebar__header {
  padding: 16px 16px 12px;
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.06);
  flex-shrink: 0;
}
.studies-sidebar__title {
  font-size: 15px;
  font-weight: 600;
}
.studies-sidebar__body {
  flex: 1;
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.studies-sidebar__item {
  justify-content: start;
  flex-shrink: 0;
  letter-spacing: normal;
}
</style>
