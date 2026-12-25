<template>
  <AtlasButton icon="mdi-plus" @click="open = true">Register site</AtlasButton>
  <AtlasDialog
    v-model="open"
    title="Register site"
    max-width="520"
    :persistent="busy"
    :show-close="!busy"
    @close="close"
  >
    <template v-if="!secret">
      <AtlasTextField v-model="name" label="Name" />
      <AtlasTextField v-model="contact" label="Contact email" type="email" />
    </template>
    <template v-else>
      <AtlasAlert severity="warning" class="mb-4">
        Copy the client secret now — it will not be shown again.
      </AtlasAlert>
      <AtlasTextField
        :model-value="clientId"
        label="Client ID"
        readonly
        :append-icon="copied === 'id' ? 'mdi-check' : 'mdi-content-copy'"
        @click:append-inner="copy('id', clientId)"
      />
      <AtlasTextField
        :model-value="secret"
        label="Client secret"
        readonly
        :append-icon="copied === 'secret' ? 'mdi-check' : 'mdi-content-copy'"
        @click:append-inner="copy('secret', secret)"
      />
    </template>
    <template #actions>
      <AtlasButton v-if="!secret" :loading="busy" @click="submit">Create</AtlasButton>
      <AtlasButton v-else @click="close">Done</AtlasButton>
    </template>
  </AtlasDialog>
</template>

<script setup lang="ts">
import { AtlasAlert, AtlasButton, AtlasDialog, AtlasTextField } from '@ohdsi/atlas-ui';
import { ref } from 'vue';
import { useSitesStore } from '../stores/sites';

const emit = defineEmits<{ created: [] }>();
const store = useSitesStore();
const open = ref(false);
const busy = ref(false);
const name = ref('');
const contact = ref('');
const clientId = ref('');
const secret = ref('');
const copied = ref<'id' | 'secret' | null>(null);

async function copy(which: 'id' | 'secret', value: string) {
  try {
    await navigator.clipboard.writeText(value);
    copied.value = which;
    setTimeout(() => {
      if (copied.value === which) copied.value = null;
    }, 1500);
  } catch {
    // clipboard unavailable (e.g. non-secure context) — ignore
  }
}

async function submit() {
  busy.value = true;
  try {
    const created = await store.register({ name: name.value, contact: contact.value });
    clientId.value = created.cognitoClientId;
    secret.value = created.clientSecret;
    emit('created');
  } finally {
    busy.value = false;
  }
}
function close() {
  open.value = false;
  name.value = contact.value = clientId.value = secret.value = '';
  copied.value = null;
}
</script>
