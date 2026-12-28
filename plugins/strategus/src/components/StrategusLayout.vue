<template>
  <div class="strategus-layout">
    <div class="strategus-page-shell">
      <SidebarNav />
      <main class="strategus-detail">
        <slot />
      </main>
    </div>
  </div>
</template>
<script setup lang="ts">
import SidebarNav from './SidebarNav.vue';
</script>
<style scoped>
.strategus-layout {
  height: calc(100vh - 60px);
  padding: 24px;
  background: rgb(var(--v-theme-background));
  overflow: hidden;
}
.strategus-page-shell {
  display: flex;
  background: rgb(var(--v-theme-surface));
  border-radius: var(--atlas-radius-lg);
  box-shadow: var(--atlas-elevation-ambient), var(--atlas-elevation-diffuse);
  height: 100%;
  overflow: hidden;
}
.strategus-detail {
  flex: 1;
  overflow-y: auto;
  padding: 20px 24px;
}
</style>

<!-- Global (non-scoped) styles for content rendered via <slot/>.
     :deep() only pierces direct descendants of the scoped component;
     slotted content rendered by sibling Vue components is out of scope. -->
<style>
.strategus-detail .module-checks {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
@media (max-width: 900px) {
  .strategus-detail .module-checks { grid-template-columns: 1fr; }
}

/* Page header — match the compact AtlasPageShell title (26px light) */
.strategus-detail h1.text-h4 { font-size: 26px !important; font-weight: 300 !important; line-height: 1.2; letter-spacing: 0.01em; color: rgb(var(--v-theme-primary)); }
.strategus-detail .text-subtitle-1 { font-size: 14px !important; font-weight: 400; color: rgba(var(--v-theme-on-surface), .62); }
.strategus-detail .text-overline { font-size: 11px !important; letter-spacing: 0.1em; line-height: 1.4; color: rgba(var(--v-theme-on-surface), .54); font-weight: 500; }
.strategus-detail .text-body-2 { font-size: 13px !important; }
.strategus-detail .text-caption { font-size: 12px !important; }

/* Compact empty-state used by lists when nothing is added yet */
.strategus-detail .empty-state-compact {
  padding: 10px 14px;
  margin-bottom: 8px;
  font-size: 12px;
  color: rgba(var(--v-theme-on-surface), 0.45);
  background: rgba(var(--v-theme-on-surface), 0.02);
  border: 1px dashed rgba(var(--v-theme-on-surface), 0.08);
  border-radius: 8px;
}

/* Lightweight bordered table for inline lists */
.strategus-detail .bordered-table {
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  border-radius: 8px;
  overflow: hidden;
  background: rgb(var(--v-theme-surface));
}

/* Sub-section label used inside Outcomes panel etc. */
.strategus-detail .sub-label {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.4px;
  color: rgba(var(--v-theme-on-surface), 0.55);
  margin-bottom: 6px;
}
.strategus-detail .sub-label__count {
  margin-left: 4px;
  font-weight: 400;
  color: rgba(var(--v-theme-on-surface), 0.4);
  text-transform: none;
  letter-spacing: 0;
}
</style>
