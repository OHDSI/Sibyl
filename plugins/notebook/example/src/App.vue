<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import {
  Notebook,
  PyodideKernel,
  createEmptyNotebook,
  parseIpynb,
  serializeIpynb,
  type NotebookData,
} from '../../src'
import { AtlasAlert, AtlasButton, AtlasDialog } from '@ohdsi/atlas-ui'
import { Download, Upload, FileText } from 'lucide-vue-next'

const pyodideKernel = new PyodideKernel()

const editor = ref<InstanceType<typeof Notebook> | null>(null)
const notebookData = ref<NotebookData>(createEmptyNotebook())
const hasUnsavedChanges = ref(false)
const confirmNew = ref(false)
const importError = ref('')
const fileInput = ref<HTMLInputElement | null>(null)

function handleBeforeUnload(event: BeforeUnloadEvent) {
  if (hasUnsavedChanges.value) {
    event.preventDefault()
    event.returnValue = ''
    return ''
  }
}
onMounted(() => window.addEventListener('beforeunload', handleBeforeUnload))
onUnmounted(() => window.removeEventListener('beforeunload', handleBeforeUnload))

function handleChange(data: NotebookData) {
  notebookData.value = data
  hasUnsavedChanges.value = true
}

function handleDownload() {
  const content = serializeIpynb(notebookData.value)
  const blob = new Blob([content], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${notebookData.value.metadata.title || 'notebook'}.ipynb`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
  hasUnsavedChanges.value = false
}

function handleUploadClick() {
  fileInput.value?.click()
}

function handleFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  importError.value = ''
  const reader = new FileReader()
  reader.onload = (e) => {
    try {
      const content = e.target?.result as string
      const imported = parseIpynb(content)
      const titleFromFile = file.name.replace(/\.ipynb$/, '')
      editor.value?.setNotebookData({
        ...imported,
        metadata: { ...imported.metadata, title: titleFromFile },
      })
      hasUnsavedChanges.value = false
    } catch (error) {
      console.error('Failed to parse notebook:', error)
      importError.value = 'The file could not be opened. Choose a valid .ipynb notebook.'
    }
  }
  reader.readAsText(file)
  input.value = ''
}

function createNotebook() {
  confirmNew.value = false
  importError.value = ''
  editor.value?.setNotebookData(createEmptyNotebook())
  hasUnsavedChanges.value = false
}
</script>

<template>
  <div class="min-h-screen flex flex-col">
    <header class="border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div class="container flex h-14 items-center gap-4 px-4">
        <h1 class="text-lg font-semibold">Notebook</h1>
        <div class="ml-auto flex items-center gap-2">
          <AtlasButton variant="secondary" size="sm" @click="hasUnsavedChanges ? confirmNew = true : createNotebook()">
            <FileText class="mr-2 h-4 w-4" />
            New
          </AtlasButton>
          <AtlasButton variant="secondary" size="sm" @click="handleUploadClick">
            <Upload class="mr-2 h-4 w-4" />
            Open
          </AtlasButton>
          <AtlasButton variant="secondary" size="sm" @click="handleDownload">
            <Download class="mr-2 h-4 w-4" />
            Save
          </AtlasButton>
        </div>
      </div>
    </header>

    <AtlasDialog v-model="confirmNew" title="Discard unsaved changes?" :show-close="false">
      Starting a new notebook will discard your changes.
      <template #actions>
        <AtlasButton variant="ghost" @click="confirmNew = false">Cancel</AtlasButton>
        <AtlasButton tone="danger" @click="createNotebook">Discard changes</AtlasButton>
      </template>
    </AtlasDialog>
    <AtlasAlert v-if="importError" severity="danger">{{ importError }}</AtlasAlert>
    <input ref="fileInput" type="file" accept=".ipynb" class="hidden" @change="handleFileChange" />

    <main class="flex-1 container px-4 py-6">
      <Notebook
        ref="editor"
        :initial-data="notebookData"
        :on-change="handleChange"
        :kernels="[pyodideKernel]"
        :default-kernel-config="{ type: 'pyodide' }"
        :show-toolbar="true"
        :show-line-numbers="true"
      />
    </main>

    <footer class="border-t py-4">
      <div class="container px-4 text-center text-sm text-muted-foreground">
        Notebook Component Demo
      </div>
    </footer>
  </div>
</template>
