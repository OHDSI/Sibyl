<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { mountRootParcel } from 'single-spa'
import { AtlasButton, AtlasFab, AtlasIconButton } from '@ohdsi/atlas-ui'
import { useAuthStore } from '@/stores/auth'
import { isExpired } from '@/services/auth/trexAuth'
import { pythiaConfig, PYTHIA_ID } from '../pythia'

const auth = useAuthStore()
const expired = ref(false)
const study = ref<string>()
// Keep chat history while collapsed, but dispose the parcel between studies.
const panel = ref<'absent' | 'visible' | 'hidden'>('absent')
const open = computed(() => panel.value === 'visible')
const failed = ref(false)
const target = ref<HTMLElement>()
const closeButton = ref<HTMLElement>()
const fab = computed(() => pythiaConfig.value?.fab)

// Pinia's session is reactive, wall-clock time isn't. Honour the existing
// one-minute auth skew even on an idle tab.
watch(() => auth.session?.expires_at, (expiry, _, cleanup) => {
  let timer: ReturnType<typeof setTimeout>
  function check() {
    expired.value = !auth.session || !expiry || isExpired(auth.session)
    if (!expired.value && expiry) {
      timer = setTimeout(check, Math.min(2147483647, (expiry - 59) * 1000 - Date.now()))
    }
  }
  check()
  cleanup(() => clearTimeout(timer))
}, { immediate: true, flush: 'sync' })

function permitted() {
  const cfg = pythiaConfig.value
  return !!(cfg && !expired.value && auth.session && !isExpired(auth.session) && auth.authContext.isAuthenticated
    && auth.authContext.token && auth.authContext.hasPermission(cfg.permission))
}

function readStudy() {
  const key = window.__pythiaClientTools?.studySession
  study.value = permitted() && typeof key === 'string' && key ? key : undefined
}

function announce(enabled: boolean) {
  if (!!window.__sibylPythiaEnabled === enabled) return
  window.__sibylPythiaEnabled = enabled
  window.dispatchEvent(new CustomEvent('sibyl:pythia-enabled', { detail: enabled }))
}

watch([pythiaConfig, () => auth.authContext, expired], () => {
  announce(false)
  panel.value = 'absent'
  announce(permitted())
  readStudy()
}, { immediate: true, flush: 'sync' })

watch(study, () => { panel.value = 'absent' }, { flush: 'sync' })
function show() {
  readStudy()
  if (study.value) panel.value = 'visible'
}
function close() {
  panel.value = 'hidden'
  document.getElementById('sibyl-pythia-fab')?.focus()
}

onMounted(() => {
  window.addEventListener('sibyl:context', readStudy)
  window.addEventListener('sibyl:pythia-open', show)
})
onBeforeUnmount(() => {
  window.removeEventListener('sibyl:context', readStudy)
  window.removeEventListener('sibyl:pythia-open', show)
  announce(false)
})

// The study tool registry owns proposals. Never route Atlas cohort mutations
// or pass study data through the generic host message bus.
const messageBus = {
  async request(type: string) {
    if (type === 'app.getContext' || type === 'cohort.getContext') return { sourceKey: null, cohort: null }
    throw new Error('Unsupported assistant request')
  },
  send() {},
  subscribe() { return () => {} },
}

watch(target, async (el, _, cleanup) => {
  const cfg = pythiaConfig.value
  if (!el || !cfg || !study.value || !permitted()) return
  const session = study.value
  const context = auth.authContext
  let active = true
  let dispose: (() => void) | undefined
  cleanup(() => {
    active = false
    dispose?.()
  })
  const current = () => active && panel.value !== 'absent' && context === auth.authContext &&
    session === study.value && cfg === pythiaConfig.value && permitted()
  try {
    const module = await window.System.import(cfg.entryPoint)
    if (!current()) return
    const props = {
      domElement: el, name: PYTHIA_ID, authContext: context, messageBus,
      hostMode: 'sibyl', chatEndpoint: cfg.chatEndpoint,
      getToken: async () => current() ? context.token : '',
    }
    const parcel = mountRootParcel(module as Parameters<typeof mountRootParcel>[0], props)
    await parcel.mountPromise
    dispose = () => { void parcel.unmount().catch(() => {}) }
    if (!current()) dispose()
  } catch {
    if (current()) failed.value = true
  }
}, { flush: 'post' })

watch(panel, value => {
  if (value === 'absent') failed.value = false
  if (value === 'visible') closeButton.value?.querySelector('button')?.focus()
}, { flush: 'post' })
</script>

<template>
  <Teleport to="head">
    <link v-if="pythiaConfig && panel !== 'absent' && study" rel="stylesheet" :href="pythiaConfig.stylesheet" />
  </Teleport>
  <Teleport to="body">
    <div v-if="fab && study" class="pythia-host" :class="fab.position || 'bottom-right'">
      <AtlasFab
        id="sibyl-pythia-fab"
        :icon="fab.icon"
        :color="fab.color || 'primary'"
        :ariaLabel="fab.label"
        :aria-expanded="open"
        aria-controls="sibyl-pythia-panel"
        data-testid="plugin-fab-pythia-plugin"
        @click="open ? close() : show()"
      />
      <section v-if="panel !== 'absent'" v-show="open" :key="study"
        id="sibyl-pythia-panel" class="plugin-overlay-panel" role="dialog"
        :aria-label="fab.label" @keydown.esc="close">
        <div ref="closeButton" class="panel-actions">
          <AtlasIconButton icon="mdi-close" ariaLabel="Close assistant" @click="close" />
        </div>
        <div v-if="failed" role="alert" class="pa-4">
          The assistant could not load.
          <AtlasButton variant="ghost" @click="failed = false">Retry</AtlasButton>
        </div>
        <div v-else ref="target" class="parcel" />
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.pythia-host { position: fixed; z-index: 2000; }
.bottom-right, .bottom-left { bottom: 24px; }
.top-right, .top-left { top: 24px; }
.bottom-right, .top-right { right: 24px; }
.bottom-left, .top-left { left: 24px; }
.plugin-overlay-panel {
  position: absolute;
  display: flex;
  flex-direction: column;
  width: min(440px, 100vw - 48px);
  height: min(680px, 100dvh - 120px);
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 4px 20px #0003;
  border-radius: 12px;
  overflow: hidden;
}
.bottom-right .plugin-overlay-panel, .bottom-left .plugin-overlay-panel { bottom: calc(100% + 12px); }
.top-right .plugin-overlay-panel, .top-left .plugin-overlay-panel { top: calc(100% + 12px); }
.bottom-right .plugin-overlay-panel, .top-right .plugin-overlay-panel { right: 0; }
.bottom-left .plugin-overlay-panel, .top-left .plugin-overlay-panel { left: 0; }
.panel-actions { display: flex; justify-content: flex-end; padding: 4px; }
.parcel { flex: 1; min-height: 0; }
.parcel :deep(> *) { height: 100%; }
</style>
