<template>
  <v-app>
    <v-app-bar flat density="comfortable">
      <v-app-bar-title>Network Studies — Coordination Center</v-app-bar-title>
      <template v-if="authed">
        <AtlasButton to="/sites" variant="ghost">Sites</AtlasButton>
        <AtlasButton to="/studies" variant="ghost">Studies</AtlasButton>
        <AtlasButton to="/submissions" variant="ghost">Submissions</AtlasButton>
        <AtlasButton variant="ghost" @click="logout">Sign out</AtlasButton>
      </template>
    </v-app-bar>
    <v-main>
      <AtlasContainer><router-view /></AtlasContainer>
    </v-main>
  </v-app>
</template>

<script setup lang="ts">
import { AtlasButton, AtlasContainer } from '@ohdsi/atlas-ui';
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { isAuthenticated, logout as doLogout } from './auth/session';

const route = useRoute();
const router = useRouter();

// isAuthenticated() reads localStorage (non-reactive), so re-evaluate whenever the
// route changes — covers the post-login callback redirect and logout.
const authed = computed(() => {
  void route.fullPath;
  return isAuthenticated();
});

function logout() {
  doLogout();
  void router.push('/login');
}
</script>
