<script setup lang="ts">
import { computed } from 'vue'
import { Plus, Code, FileText, Play, Square, Undo2, Redo2, ChevronDown } from 'lucide-vue-next'
import { AtlasButton, AtlasDivider, AtlasMenu, AtlasList, AtlasListItem } from '@ohdsi/atlas-ui'
import { cn } from '@/lib/utils'
import type { KernelStatus } from '@/kernels/types'
import type { CellLanguage } from '@/types/notebook'
import type { KernelInfo } from '@/hooks/useKernel'

export type { KernelInfo }

const props = withDefaults(
  defineProps<{
    kernelStatus: KernelStatus
    isExecuting: boolean
    canUndo: boolean
    canRedo: boolean
    activeKernelId?: string
    availableKernels?: KernelInfo[]
    showKernelSelector?: boolean
    kernelStatuses?: Map<string, KernelStatus>
    class?: string
  }>(),
  { availableKernels: () => [], showKernelSelector: true }
)

const emit = defineEmits<{
  addCodeCell: [language?: CellLanguage]
  addMarkdownCell: []
  runAllCells: []
  interruptExecution: []
  undo: []
  redo: []
  kernelChange: [kernelId: string]
}>()

const activeKernel = computed(() => props.availableKernels.find((k) => k.id === props.activeKernelId))
const hasPerKernelStatuses = computed(() => props.kernelStatuses && props.kernelStatuses.size > 0)

function statusLabel(status: KernelStatus): string {
  const labels: Record<KernelStatus, string> = {
    disconnected: 'Not connected',
    connecting: 'Starting…',
    idle: 'Ready',
    busy: 'Running…',
    error: 'Failed to start',
  }
  return labels[status] ?? status
}

function statusHint(status: KernelStatus): string | undefined {
  if (status === 'error') return 'The kernel could not start. Run a cell to try again.'
  if (status === 'disconnected') return 'The kernel starts when you run your first cell.'
  return undefined
}

function dotClass(st: KernelStatus): string {
  return cn(
    'h-2 w-2 shrink-0 rounded-full',
    st === 'idle' && 'bg-success',
    st === 'busy' && 'bg-warning animate-pulse',
    st === 'connecting' && 'bg-warning animate-pulse',
    st === 'error' && 'bg-destructive',
    st === 'disconnected' && 'bg-muted'
  )
}
</script>

<template>
  <div :class="cn('flex flex-wrap items-center gap-1 rounded-lg border border-border bg-background p-1', props.class)">
    <AtlasMenu>
      <template #activator="{ props: trigger }">
        <AtlasButton v-bind="trigger" variant="ghost" size="sm">
          <Plus class="h-3 w-3" />
          Add Cell
        </AtlasButton>
      </template>
      <AtlasList role="menu">
        <AtlasListItem role="menuitem" @click="emit('addCodeCell', 'python')">
          <Code class="mr-2 inline-block h-4 w-4" />
          Python Cell
        </AtlasListItem>
        <AtlasListItem role="menuitem" @click="emit('addCodeCell', 'r')">
          <Code class="mr-2 inline-block h-4 w-4" />
          R Cell
        </AtlasListItem>
        <AtlasListItem role="menuitem" @click="emit('addMarkdownCell')">
          <FileText class="mr-2 inline-block h-4 w-4" />
          Markdown Cell
        </AtlasListItem>
      </AtlasList>
    </AtlasMenu>

    <AtlasDivider vertical class="mx-1" />

    <AtlasButton
      v-if="isExecuting"
      variant="ghost"
      size="sm"
      tone="danger"
      @click="emit('interruptExecution')"
    >
      <Square class="h-3 w-3" />
      Stop
    </AtlasButton>
    <AtlasButton
      v-else
      variant="ghost"
      size="sm"
      :disabled="kernelStatus !== 'idle'"
      @click="emit('runAllCells')"
    >
      <Play class="h-3 w-3" />
      Run All
    </AtlasButton>

    <AtlasDivider vertical class="mx-1" />

    <AtlasButton
      variant="ghost"
      size="xs"
      class="notebook-icon"
      :disabled="!canUndo"
      title="Undo (Ctrl+Z)"
      aria-label="Undo (Ctrl+Z)"
      @click="emit('undo')"
    >
      <Undo2 class="h-3.5 w-3.5" />
    </AtlasButton>
    <AtlasButton
      variant="ghost"
      size="xs"
      class="notebook-icon"
      :disabled="!canRedo"
      title="Redo (Ctrl+Shift+Z)"
      aria-label="Redo (Ctrl+Shift+Z)"
      @click="emit('redo')"
    >
      <Redo2 class="h-3.5 w-3.5" />
    </AtlasButton>

    <div class="ml-auto flex items-center gap-2 px-1 text-xs">
      <template v-if="showKernelSelector && availableKernels.length > 0">
        <AtlasMenu location="bottom end">
          <template #activator="{ props: trigger }">
            <AtlasButton v-bind="trigger"
              variant="ghost"
              size="sm"
              :disabled="kernelStatus === 'busy' || isExecuting"
            >
              {{ activeKernel?.name || 'Select Kernel' }}
              <ChevronDown class="h-3 w-3" />
            </AtlasButton>
          </template>
          <AtlasList role="menu">
            <AtlasListItem role="menuitem"
              v-for="kernel in availableKernels"
              :key="kernel.id"
              :active="kernel.id === activeKernelId"
              @click="emit('kernelChange', kernel.id)"
            >
              <div class="flex flex-col">
                <span>{{ kernel.name }}</span>
                <span class="text-xs text-muted-foreground">{{ kernel.languages.join(', ') }}</span>
              </div>
            </AtlasListItem>
          </AtlasList>
        </AtlasMenu>
        <AtlasDivider vertical />
      </template>

      <template v-if="hasPerKernelStatuses">
        <template v-for="(k, i) in availableKernels" :key="k.id">
          <AtlasDivider v-if="i > 0" vertical />
          <div class="flex items-center gap-1.5">
            <div :class="dotClass(kernelStatuses?.get(k.id) ?? 'disconnected')" />
            <span class="text-[11px] whitespace-nowrap text-muted-foreground">
              {{ k.languages.includes('r') ? 'R' : 'Python' }}
            </span>
          </div>
        </template>
      </template>
      <template v-else-if="availableKernels.length > 0">
        <div
          class="flex items-center gap-1.5 rounded-full border border-muted bg-muted/40 px-2 py-px"
          :title="statusHint(kernelStatus)"
        >
          <div :class="dotClass(kernelStatus)" />
          <span class="text-[11px] whitespace-nowrap text-muted-foreground">{{ statusLabel(kernelStatus) }}</span>
        </div>
      </template>
    </div>
  </div>
</template>
