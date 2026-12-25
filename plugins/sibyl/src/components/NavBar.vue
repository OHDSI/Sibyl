<template>
  <header class="nav-bar">
    <div class="nav-bar__container">
      <img :src="ohdsiLogo" alt="OHDSI" class="nav-bar__ohdsi-logo" >
      <router-link to="/" class="nav-bar__brand" data-test="brand">SIBYL</router-link>

      <nav class="nav-bar__nav-wrapper" aria-label="Main">
        <ul class="nav-bar__nav nav-bar__nav-list">
          <li
            class="nav-bar__nav-item"
            :class="{ 'nav-bar__nav-item--active': isHomeActive }"
          >
            <AtlasButton variant="ghost" to="/" class="nav-bar__nav-link" data-test="nav-home">
              Home
            </AtlasButton>
          </li>
          <li
            v-for="item in menuItems"
            :key="item.id"
            class="nav-bar__nav-item"
            :class="{ 'nav-bar__nav-item--active': isItemActive(item.route) }"
          >
            <AtlasButton
              variant="ghost"
              :to="item.route"
              class="nav-bar__nav-link"
              :data-test="`nav-${item.pluginId}`"
            >
              {{ item.name }}
            </AtlasButton>
          </li>
          <li
            v-if="menuItems.length === 0"
            class="nav-bar__nav-item nav-bar__nav-item--muted"
            data-test="nav-empty"
          >
            <span class="nav-bar__nav-link nav-bar__nav-link--muted">No plugins registered</span>
          </li>
        </ul>
      </nav>

      <div class="nav-bar__actions">
        <AtlasIconButton
          icon="mdi-cog"
          variant="text"
          ariaLabel="Open settings panel"
          data-test="nav-settings"
          @click="ui.toggleSettings()"
        />
        <AtlasMenu v-if="auth.user">
          <template #activator="{ props }">
            <AtlasButton
              variant="ghost"
              v-bind="props"
              icon="mdi-menu-down"
              icon-position="end"
              data-test="nav-user-menu"
            >
              <AtlasIcon left>mdi-account-circle</AtlasIcon>
              {{ userDisplayName }}
            </AtlasButton>
          </template>
          <AtlasList>
            <AtlasListItem title="Sign out" data-test="nav-logout" @click="handleLogout">
              <template #prepend>
                <AtlasIcon>mdi-logout</AtlasIcon>
              </template>
            </AtlasListItem>
          </AtlasList>
        </AtlasMenu>
      </div>
    </div>
  </header>
</template>

<script setup lang="ts">
import { ref, computed, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  generatePluginMenuItems,
  type PluginMenuItem,
} from '@/plugins/navigation/PluginMenuIntegration'
import { useUiStore } from '@/stores/ui'
import { useAuthStore } from '@/stores/auth'
import { pluginRegistry } from '@/plugins/core/PluginRegistry'
import ohdsiLogo from '@/assets/ohdsi-logo.png'
import { AtlasIconButton, AtlasButton, AtlasIcon, AtlasList, AtlasListItem, AtlasMenu } from '@ohdsi/atlas-ui'

const route = useRoute()
const router = useRouter()
const ui = useUiStore()
const auth = useAuthStore()

// Prefer the profile name, fall back to email (mirrors trexAuth's username rule).
const userDisplayName = computed(
  () => auth.user?.user_metadata?.name || auth.user?.email || 'Account',
)

function handleLogout(): void {
  auth.logout()
  void router.push({ name: 'login' })
}

const menuItems = ref<PluginMenuItem[]>(generatePluginMenuItems())

// Plugins register AFTER the app mounts (see main.ts bootstrap order), so
// refresh the menu whenever the registry changes (add/remove/hot-reload).
const unsubscribe = pluginRegistry.onPluginChange(() => {
  menuItems.value = generatePluginMenuItems()
})
onUnmounted(unsubscribe)

const isHomeActive = computed(() => route.path === '/')
function isItemActive(itemRoute: string): boolean {
  return route.path.startsWith(itemRoute)
}
</script>

<style scoped>
.nav-bar {
  width: 100%;
  height: 60px;
  background-color: rgb(var(--v-theme-surface));
  border-bottom: 1px solid rgba(var(--v-border-color), 0.16);
}

.nav-bar__container {
  display: flex;
  align-items: center;
  height: 100%;
}

.nav-bar__ohdsi-logo {
  display: block;
  height: 48px;
  margin-left: 1rem;
  margin-right: 0.5rem;
}

.nav-bar__brand {
  font-size: 22px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: rgb(var(--v-theme-primary));
  text-decoration: none;
  line-height: 1;
}

.nav-bar__brand:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
  border-radius: 2px;
}

.nav-bar__nav-wrapper {
  display: flex;
  align-items: center;
}

.nav-bar__actions {
  margin-left: auto;
  margin-right: 0.5rem;
  display: flex;
  align-items: center;
  gap: 0.25rem;
}

.nav-bar__nav-list {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  list-style: none;
  margin: 0;
  padding-left: 1.5rem;
}

.nav-bar__nav-item {
  position: relative;
}

.nav-bar__nav-link {
  min-height: 40px;
  color: rgba(var(--v-theme-on-surface), 0.7);
  font-weight: 400;
  text-decoration: none;
  transition: color 0.15s ease-in-out;
  font-size: 14px;
}

.nav-bar__nav-link:hover {
  color: rgb(var(--v-theme-primary));
}

.nav-bar__nav-link--muted {
  font-style: italic;
  cursor: default;
  opacity: 0.7;
}

.nav-bar__nav-item--active .nav-bar__nav-link {
  color: rgb(var(--v-theme-primary));
  font-weight: 500;
}

.nav-bar__nav-item--active::after {
  content: '';
  position: absolute;
  bottom: -10px;
  left: 8px;
  right: 8px;
  height: 2px;
  background-color: rgb(var(--v-theme-primary));
  border-radius: 2px;
}
</style>
