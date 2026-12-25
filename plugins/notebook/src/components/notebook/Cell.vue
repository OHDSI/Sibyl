<script setup lang="ts">
import { MoreHorizontal, Play, Trash2, ChevronUp, ChevronDown, Copy } from 'lucide-vue-next'
import { AtlasButton, AtlasDivider, AtlasMenu, AtlasList, AtlasListItem } from '@ohdsi/atlas-ui'
import CodeCell from './CodeCell.vue'
import MarkdownCell from './MarkdownCell.vue'
import CellOutput from './CellOutput.vue'
import { cn } from '@/lib/utils'
import type { CellData, CellLanguage } from '@/types/notebook'
import { isCodeCell } from '@/types/notebook'

withDefaults(
  defineProps<{
    cell: CellData
    isSelected: boolean
    showLineNumbers?: boolean
    readOnly?: boolean
    kernelReady?: boolean
    canMoveUp?: boolean
    canMoveDown?: boolean
  }>(),
  { showLineNumbers: true, readOnly: false, kernelReady: true, canMoveUp: true, canMoveDown: true }
)

const emit = defineEmits<{
  select: []
  updateSource: [source: string]
  run: []
  delete: []
  moveUp: []
  moveDown: []
  duplicate: []
  changeLanguage: [language: CellLanguage]
}>()
</script>

<template>
  <div :class="cn('group relative', isSelected && 'z-10')" @click="emit('select')">
    <!-- Cell type label -->
    <span
      class="absolute -top-2 right-2 z-20 rounded-md bg-background/95 px-2 py-0.5 text-[11px] font-medium text-primary shadow-sm ring-1 ring-border/50 select-none"
    >
      {{ isCodeCell(cell) ? (cell.language === 'r' ? 'R' : 'Python') : 'Markdown' }}
    </span>

    <!-- Action bar -->
    <div
      v-if="!readOnly"
      :class="cn(
        'absolute -top-2 right-2 z-30 flex items-center gap-1 rounded-md bg-card px-2 py-1 shadow-sm ring-1 ring-border/50 opacity-0 transition-opacity',
        !isSelected && 'group-hover:opacity-100 focus-within:opacity-100',
        isSelected && 'opacity-100',
      )"
    >
      <AtlasMenu v-if="isCodeCell(cell)">
        <template #activator="{ props: trigger }">
          <AtlasButton v-bind="trigger"
            variant="ghost"
            size="sm"
            tone="primary"
            @click.stop
          >
            {{ cell.language === 'r' ? 'R' : 'Python' }}
          </AtlasButton>
        </template>
        <AtlasList role="menu">
          <AtlasListItem role="menuitem" @click="emit('changeLanguage', 'python')">Python</AtlasListItem>
          <AtlasListItem role="menuitem" @click="emit('changeLanguage', 'r')">R</AtlasListItem>
        </AtlasList>
      </AtlasMenu>
      <span v-else class="px-2 text-[11px] font-medium text-primary select-none">Markdown</span>

      <AtlasButton
        v-if="isCodeCell(cell)"
        variant="ghost"
        size="xs"
        class="notebook-icon"
        :disabled="!kernelReady"
        title="Run cell (Shift+Enter)"
        aria-label="Run cell (Shift+Enter)"
        @click.stop="emit('run')"
      >
        <Play class="h-4 w-4" />
      </AtlasButton>

      <AtlasButton
        variant="ghost"
        size="xs"
        class="notebook-icon"
        :disabled="!canMoveUp"
        title="Move up"
        aria-label="Move up"
        @click.stop="emit('moveUp')"
      >
        <ChevronUp class="h-4 w-4" />
      </AtlasButton>

      <AtlasButton
        variant="ghost"
        size="xs"
        class="notebook-icon"
        :disabled="!canMoveDown"
        title="Move down"
        aria-label="Move down"
        @click.stop="emit('moveDown')"
      >
        <ChevronDown class="h-4 w-4" />
      </AtlasButton>

      <AtlasMenu location="bottom end">
        <template #activator="{ props: trigger }">
          <AtlasButton v-bind="trigger" variant="ghost" size="xs" class="notebook-icon" aria-label="Cell actions" @click.stop>
            <MoreHorizontal class="h-4 w-4" />
          </AtlasButton>
        </template>
        <AtlasList role="menu">
          <template v-if="isCodeCell(cell) && kernelReady">
            <AtlasListItem role="menuitem" @click="emit('run')">
              <Play class="mr-2 inline-block h-4 w-4" />
              Run cell
            </AtlasListItem>
            <AtlasDivider />
          </template>
          <AtlasListItem role="menuitem" @click="emit('duplicate')">
            <Copy class="mr-2 inline-block h-4 w-4" />
            Duplicate
          </AtlasListItem>
          <AtlasDivider />
          <AtlasListItem role="menuitem" class="text-error" @click="emit('delete')">
            <Trash2 class="mr-2 inline-block h-4 w-4" />
            Delete
          </AtlasListItem>
        </AtlasList>
      </AtlasMenu>
    </div>

    <div class="py-2">
      <template v-if="isCodeCell(cell)">
        <CodeCell
          :source="cell.source"
          :language="cell.language"
          :execution-count="cell.executionCount"
          :execution-state="cell.executionState"
          :is-selected="isSelected"
          :read-only="readOnly"
          :show-line-numbers="showLineNumbers"
          @change="emit('updateSource', $event)"
          @focus="emit('select')"
        />
        <CellOutput v-if="cell.outputs.length > 0" :outputs="cell.outputs" />
      </template>
      <MarkdownCell
        v-else
        :source="cell.source"
        :is-selected="isSelected"
        :read-only="readOnly"
        :show-line-numbers="showLineNumbers"
        @change="emit('updateSource', $event)"
        @focus="emit('select')"
      />
    </div>
  </div>
</template>
