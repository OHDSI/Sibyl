<template>
  <div class="text-center mt-16">
    <AtlasProgressCircular v-if="!error" indeterminate />
    <AtlasAlert v-else severity="danger" variant="tonal">{{ error }}</AtlasAlert>
  </div>
</template>

<script setup lang="ts">
import { AtlasAlert, AtlasProgressCircular } from '@ohdsi/atlas-ui';
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { handleCallback } from '../auth/session';

const error = ref('');
const router = useRouter();

onMounted(async () => {
  try {
    await handleCallback(location.search);
    await router.replace('/sites');
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'sign-in failed';
  }
});
</script>
