<template>
  <AtlasDialog
    :model-value="open"
    title="You have unsaved changes"
    :max-width="440"
    data-testid="unsaved-changes-dialog"
    @close="emit('stay')"
    @update:model-value="(v: boolean) => { if (!v) emit('stay') }"
  >
    <p class="text-body-2">
      If you navigate away now, any unsaved changes will be lost. This action cannot be undone.
    </p>
    <template #actions>
      <AtlasButton variant="ghost" data-testid="leave-page-button" @click="emit('leave')">Leave without saving</AtlasButton>
      <AtlasButton ref="stayButton" data-testid="stay-page-button" @click="emit('stay')">Stay on page</AtlasButton>
    </template>
  </AtlasDialog>
</template>

<script setup lang="ts">
import { ref, watch, nextTick } from 'vue';
import { AtlasButton, AtlasDialog } from '@ohdsi/atlas-ui';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'stay'): void; (e: 'leave'): void }>();

const stayButton = ref<{ $el?: HTMLElement } | null>(null);

// Stay is the safe choice, so it gets focus when the dialog opens.
watch(() => props.open, async (isOpen) => {
  if (!isOpen) return;
  await nextTick();
  // The dialog content mounts after the overlay activates; look up by test id as a fallback.
  const el = stayButton.value?.$el ?? document.querySelector<HTMLElement>('[data-testid="stay-page-button"]');
  el?.focus();
}, { immediate: true });
</script>
