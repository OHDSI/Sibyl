<template>
  <AtlasCard
    tag="button"
    type="button"
    interactive
    padding="sm"
    class="overview-tile"
    @click="$emit('click')"
  >
    <span class="overview-tile__top">
      <AtlasIcon
        :color="iconColor || 'primary'"
        size="24"
        class="overview-tile__icon"
      >
        {{ icon }}
      </AtlasIcon>
      <AtlasIcon
        v-if="status && status.status !== 'neutral'"
        :color="statusColor"
        size="18"
      >
        {{ statusIcon }}
      </AtlasIcon>
    </span>
    <span class="overview-tile__title">
      {{ title }}
    </span>
    <span class="overview-tile__desc">
      {{ description }}
    </span>
  </AtlasCard>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { AtlasCard, AtlasIcon } from '@ohdsi/atlas-ui';
import type { ValidationResult } from '../models/Validation';

const props = defineProps<{
  icon: string;
  iconColor?: string;
  title: string;
  description: string;
  status?: ValidationResult;
}>();

defineEmits<{
  click: [];
}>();

const statusColor = computed(() => {
  if (!props.status) return 'grey';
  switch (props.status.status) {
    case 'valid': return 'success';
    case 'warning': return 'warning';
    case 'error': return 'error';
    default: return 'grey';
  }
});

const statusIcon = computed(() => {
  if (!props.status) return '';
  switch (props.status.status) {
    case 'valid': return 'mdi-check-circle';
    case 'warning': return 'mdi-alert-circle';
    case 'error': return 'mdi-close-circle';
    default: return 'mdi-circle-outline';
  }
});
</script>

<style scoped>
.overview-tile {
  width: 100%;
  text-align: left;
}

.overview-tile__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.overview-tile__icon {
  flex-shrink: 0;
}

.overview-tile__title {
  display: block;
  font-size: 14px;
  font-weight: 600;
  color: rgba(var(--v-theme-on-surface), 0.87);
  line-height: 1.3;
  margin-bottom: 4px;
}

.overview-tile__desc {
  font-size: 13px;
  color: rgba(var(--v-theme-on-surface), 0.55);
  line-height: 1.45;
}
</style>
