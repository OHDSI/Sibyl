<template>
  <AtlasDialog v-if="pending" :model-value="true" title="Review study changes" eyebrow="PYTHIA"
    subtitle="These changes affect your open draft. Saving and running remain separate."
    :max-width="680" @close="reject" @update:model-value="!$event && reject()">
    <ul class="review-list">
      <li v-for="(change, index) in pending.changes" :key="index">{{ change }}</li>
    </ul>
    <template v-if="pending.issues.length">
      <h3>Still needs attention</h3>
      <ul class="review-list">
        <li v-for="issue in pending.issues" :key="issue.panel">{{ issue.panel }} — {{ issue.message }}</li>
      </ul>
    </template>
    <p v-if="stale" role="alert">Your draft has changed. Reject this proposal and request a new one.</p>
    <template #actions>
      <AtlasButton variant="ghost" @click="reject">Reject</AtlasButton>
      <AtlasButton variant="primary" :disabled="stale" @click="apply">Apply changes</AtlasButton>
    </template>
  </AtlasDialog>
  <div v-if="canUndo" class="study-undo" role="status">
    Pythia changes applied to draft
    <AtlasButton variant="ghost" @click="undo">Undo changes</AtlasButton>
    <AtlasButton variant="ghost" @click="last = null">Dismiss</AtlasButton>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { AtlasButton, AtlasDialog } from '@ohdsi/atlas-ui'
import { useStrategusStore } from '../store/useStrategusStore'
import { registerTools, type Review } from './tools'

const store = useStrategusStore()
const pending = shallowRef<Review | null>(null)
const last = shallowRef<Review | null>(null)
let bridge: ReturnType<typeof registerTools> | undefined
onMounted(() => { bridge = registerTools(store, data => { pending.value = data }) })
onBeforeUnmount(() => bridge?.dispose())

const matches = (draft: Review['before']) => JSON.stringify(store.snapshot()) === JSON.stringify(draft)
const stale = computed(() => !!pending.value && !matches(pending.value.before))
const canUndo = computed(() => !!last.value && matches(last.value.after))
watch(canUndo, valid => { if (!valid) last.value = null })

function reject() {
  pending.value = null
  bridge?.finish()
}

// Only replace changed snapshot fields. Keep navigation, transient editor
// state and untouched object identities intact, including on undo.
function patch(from: Review['before'], to: Review['after']) {
  store.$patch(state => {
    for (const key of Object.keys(from)) {
      if (JSON.stringify(from[key]) !== JSON.stringify(to[key])) {
        Object.assign(state, { [key]: structuredClone(to[key]) })
      }
    }
  })
}
function apply() {
  const data = pending.value
  if (!data || !bridge?.active() || stale.value) return
  patch(data.before, data.after)
  last.value = data
  reject()
}
function undo() {
  if (!last.value || !bridge?.active() || !canUndo.value) return
  patch(last.value.after, last.value.before)
  last.value = null
}
</script>

<style scoped>
.review-list { padding: 0 1.5rem 1rem; overflow-wrap: anywhere; max-height: 38vh; overflow-y: auto; }
.study-undo {
  position: fixed; bottom: 1rem; left: 1rem; z-index: 20;
  background: rgb(var(--v-theme-surface)); color: rgb(var(--v-theme-on-surface));
  box-shadow: 0 2px 10px #0002; padding: .5rem 1rem; border-radius: .5rem;
}
</style>
