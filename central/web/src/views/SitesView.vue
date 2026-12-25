<template>
  <div>
    <div class="d-flex align-center mb-4">
      <h1 class="text-h5">Sites</h1>
      <AtlasSpacer />
      <RegisterSiteDialog @created="refresh" />
    </div>
    <AtlasCard v-if="pendingSites.length" class="mb-4">
      <h2 class="text-subtitle-1 mb-2">Pending registration requests</h2>
      <AtlasDataTable
        caption="Pending registration requests"
        :headers="pendingHeaders"
        :items="pendingSites"
        item-value="siteId"
        :items-per-page="-1"
        hide-default-footer
        disable-sort
      >
        <template #item.actions="{ item }">
          <AtlasButton size="sm" :loading="approving === item.siteId" @click="approve(item)">Approve</AtlasButton>
        </template>
      </AtlasDataTable>
    </AtlasCard>

    <AtlasCard padding="none" class="overflow-hidden">
      <AtlasDataTable
        caption="Sites"
        :headers="headers"
        :items="store.sites"
        item-value="siteId"
        :items-per-page="-1"
        hide-default-footer
        disable-sort
      >
        <template #item.status="{ item }">
          <AtlasChip :tone="item.status === 'active' ? 'success' : item.status === 'pending' ? 'warning' : 'neutral'">
            {{ item.status }}
          </AtlasChip>
        </template>
        <template #item.cognitoClientId="{ item }"><code>{{ item.cognitoClientId }}</code></template>
        <template #item.actions="{ item }">
          <AtlasButton size="sm" variant="ghost" :disabled="busy === item.siteId" @click="toggleStatus(item)">
            {{ item.status === 'active' ? 'Disable' : 'Enable' }}
          </AtlasButton>
          <AtlasIconButton
            icon="mdi-delete"
            v-bind="{ ariaLabel: 'Delete ' + item.name }"
            size="sm"
            tone="danger"
            variant="text"
            :loading="busy === item.siteId"
            @click="askDelete(item)"
          />
        </template>
      </AtlasDataTable>
    </AtlasCard>

    <AtlasDialog v-model="confirmOpen" title="Delete site" max-width="440" :persistent="deleting" :show-close="!deleting">
      Permanently delete <strong>{{ pending?.name }}</strong> and its client credentials?
      This cannot be undone.
      <template #actions>
        <AtlasButton variant="ghost" :disabled="deleting" @click="confirmOpen = false">Cancel</AtlasButton>
        <AtlasButton variant="danger" :loading="deleting" @click="confirmDelete">Delete</AtlasButton>
      </template>
    </AtlasDialog>
  </div>
</template>

<script setup lang="ts">
import { AtlasButton, AtlasCard, AtlasChip, AtlasDataTable, AtlasDialog, AtlasIconButton, AtlasSpacer } from '@ohdsi/atlas-ui';
import { computed, onMounted, ref } from 'vue';
import type { Site } from '@central/shared';
import { useSitesStore } from '../stores/sites';
import RegisterSiteDialog from '../components/RegisterSiteDialog.vue';

const identityHeaders = [
  { key: 'name', title: 'Name' },
  { key: 'contact', title: 'Contact' },
];
const actionsHeader = { key: 'actions', title: 'Actions', align: 'end' as const };
const pendingHeaders = [...identityHeaders, actionsHeader];
const headers = [
  ...identityHeaders,
  { key: 'status', title: 'Status' },
  { key: 'cognitoClientId', title: 'Client ID' },
  actionsHeader,
];

const store = useSitesStore();
const busy = ref<string | null>(null);
const approving = ref<string | null>(null);
const pendingSites = computed(() => store.sites.filter((s) => s.status === 'pending'));

async function approve(s: Site) {
  approving.value = s.siteId;
  try { await store.approve(s.siteId); } finally { approving.value = null; }
}
const confirmOpen = ref(false);
const deleting = ref(false);
const pending = ref<Site | null>(null);

function refresh() {
  void store.fetchAll();
}
onMounted(refresh);

async function toggleStatus(s: Site) {
  busy.value = s.siteId;
  try {
    await store.setStatus(s.siteId, s.status === 'active' ? 'disabled' : 'active');
  } finally {
    busy.value = null;
  }
}

function askDelete(s: Site) {
  pending.value = s;
  confirmOpen.value = true;
}

async function confirmDelete() {
  if (!pending.value) return;
  deleting.value = true;
  try {
    await store.remove(pending.value.siteId);
    confirmOpen.value = false;
    pending.value = null;
  } finally {
    deleting.value = false;
  }
}
</script>
