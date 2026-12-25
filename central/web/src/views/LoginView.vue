<template>
  <AtlasRow justify="center" class="mt-16">
    <AtlasCol cols="12" sm="8" md="5">
      <AtlasCard padding="lg" class="text-center">
        <h2 class="text-h5 mb-2">Coordination Center</h2>
        <p class="text-medium-emphasis mb-6">Sign in to manage sites and studies.</p>
        <AtlasButton block @click="signIn">Sign in with Cognito</AtlasButton>
      </AtlasCard>
    </AtlasCol>
  </AtlasRow>
</template>

<script setup lang="ts">
import { AtlasButton, AtlasCard, AtlasCol, AtlasRow } from '@ohdsi/atlas-ui';
import { login } from '../auth/session';
function signIn() {
  void login();
}
</script>
