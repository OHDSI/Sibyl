import { afterEach, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import Notebook from '@/components/notebook/Notebook.vue'
import Cell from '@/components/notebook/Cell.vue'
import Toolbar from '@/components/notebook/NotebookToolbar.vue'
import type { KernelPlugin } from '@/kernels/types'

enableAutoUnmount(afterEach)

function setup() {
  const kernel: KernelPlugin = {
    id: 'pyodide', name: 'Fixture', languages: ['python'], status: 'idle',
    connect: vi.fn(), disconnect: vi.fn(), interrupt: vi.fn(), onStatusChange: () => () => {},
    async *execute(code) {
      yield { type: 'status', state: 'busy' }
      yield { type: 'display_data', data: { 'text/plain': 'plot' } }
      yield { type: 'execute_result', executionCount: 0, data: { 'text/plain': code } }
    },
  }
  const onCellExecuteStart = vi.fn()
  const view = mount(Notebook, {
    props: {
      theme: { primary: '#123456' }, kernels: [kernel], onCellExecuteStart,
      initialData: { metadata: { title: 'Study' }, cells: [] },
    },
    global: { stubs: { CodeCell: true, MarkdownCell: true } },
  })
  return { view, api: view.vm, onCellExecuteStart }
}

it('runs code cells in document order, skipping markdown and clearing outputs on language changes', async () => {
  const { api, view, onCellExecuteStart } = setup()
  const first = api.addCell('code', 0, 'python')
  const text = api.addCell('markdown', 1)
  const second = api.addCell('code', 2, 'python')
  api.updateCellSource(first, 'alpha')
  api.updateCellSource(second, 'beta')
  await api.connectKernel({ type: 'pyodide' })
  await api.runCell(text)
  await api.runAllCells()
  expect(onCellExecuteStart.mock.calls.flat()).toEqual([first, second])
  expect(api.getCellData(first)).toMatchObject({ executionState: 'success', outputs: [
    { type: 'display_data' }, { type: 'execute_result', data: { 'text/plain': 'alpha' } },
  ] })
  await api.runCellsBelow(text)
  expect(onCellExecuteStart.mock.calls.flat()).toEqual([first, second, second])
  view.findAllComponents(Cell)[0].vm.$emit('changeLanguage', 'r')
  await nextTick()
  expect(api.getCellData(first)).toMatchObject({ language: 'r', executionCount: null, outputs: [] })
  api.clearAllOutputs()
  expect(api.getCellData(second)).toMatchObject({ executionState: 'idle', outputs: [] })
  await api.disconnectKernel()
})

it('keeps the original cell independent when copying, moving and deleting', async () => {
  const { api, view } = setup()
  const original = api.addCell('code', 0, 'r')
  await nextTick()
  const cell = (index: number) => view.findAllComponents(Cell)[index].vm
  cell(0).$emit('select')
  cell(0).$emit('updateSource', 'summary(x)')
  cell(0).$emit('duplicate')
  await nextTick()
  const copy = api.getNotebookData().cells[1]
  expect(copy).toMatchObject({ language: 'r', source: 'summary(x)' })
  expect(copy.id).not.toBe(original)
  cell(1).$emit('moveUp')
  await nextTick()
  expect(api.getNotebookData().cells[0].id).toBe(copy.id)
  cell(0).$emit('moveDown')
  await nextTick()
  cell(1).$emit('delete')
  expect(api.getNotebookData().cells.map(c => c.id)).toEqual([original])
})

it('retains source when converting between markdown and code with the keyboard', async () => {
  const { api, view } = setup()
  const toolbar = view.getComponent(Toolbar).vm
  toolbar.$emit('addMarkdownCell')
  const selected = () => api.getNotebookData().cells[0]
  api.updateCellSource(selected().id, 'notes')
  const key = (key: string) => {
    api.focusCell(selected().id)
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  }
  key('y')
  expect(selected()).toMatchObject({ type: 'code', source: 'notes' })
  key('b')
  expect(api.getNotebookData().cells).toHaveLength(2)
  key('m')
  expect(selected()).toMatchObject({ type: 'markdown', source: 'notes' })
  toolbar.$emit('addCodeCell', 'r')
  await flushPromises()
  expect(api.getNotebookData().cells.at(-1)).toMatchObject({ type: 'code', language: 'r' })
})
