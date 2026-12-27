<template>
  <AtlasButton
    class="sidebar-item text-none"
    :variant="store.activePanel === panel ? 'tonal' : 'ghost'"
    :aria-current="store.activePanel === panel ? 'page' : undefined"
    :aria-description="validationResult.message"
    size="sm"
    @click="activate"
  >
    <AtlasIcon
      :icon="icon"
      size="18"
      class="sidebar-item__icon"
    />
    <span class="sidebar-item__label">{{ label }}</span>
    <AtlasTooltip
      v-if="validationResult.message"
      :text="validationResult.message"
      location="right"
      :open-delay="300"
    >
      <template #activator="{ props: tooltipProps }">
        <AtlasIcon
          v-bind="tooltipProps"
          class="sidebar-item__status ml-auto"
          :icon="statusIcon"
          :color="statusColor"
          size="14"
        />
      </template>
    </AtlasTooltip>
    <AtlasIcon
      v-else
      class="sidebar-item__status ml-auto"
      :icon="statusIcon"
      :color="statusColor"
      size="14"
    />
  </AtlasButton>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { AtlasButton, AtlasIcon, AtlasTooltip } from '@ohdsi/atlas-ui';
import { useStrategusStore } from '../store/useStrategusStore';
import { useValidation } from '../store/validation';
import type { SidebarItem } from '../models/Validation';

const props = defineProps<{
  icon: string;
  label: string;
  panel: SidebarItem;
  /** Optional element id to scroll to after activating (combined scroll page). */
  scrollTo?: string;
}>();

function activate(): void {
  store.activePanel = props.panel;
  if (props.scrollTo) {
    const id = props.scrollTo;
    // wait for the target panel to render before scrolling
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }
}

const store = useStrategusStore();
const validation = useValidation();

const validationResult = computed(() => validation.statusFor(props.panel));

const statusIcon = computed(() => {
  switch (validationResult.value.status) {
    case 'valid':   return 'mdi-check-circle';
    case 'warning': return 'mdi-alert-circle';
    case 'error':   return 'mdi-close-circle';
    default:        return 'mdi-circle-outline';
  }
});

const statusColor = computed(() => {
  switch (validationResult.value.status) {
    case 'valid':   return 'success';
    case 'warning': return 'warning';
    case 'error':   return 'error';
    default:        return 'grey';
  }
});
</script>

<style scoped>
.sidebar-item {
  grid-template-columns: auto minmax(0, 1fr) auto;
  flex-shrink: 0;
  text-align: left;
  letter-spacing: normal;
}
.sidebar-item :deep(.v-btn__content) {
  width: 100%;
  gap: 8px;
}
.sidebar-item__label {
  font-size: 13px;
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

</style>
