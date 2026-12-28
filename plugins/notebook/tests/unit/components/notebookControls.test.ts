import { afterEach, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { fireEvent, screen } from '@testing-library/vue'
import { nextTick } from 'vue'
import Notebook from '@/components/notebook/Notebook.vue'
import Cell from '@/components/notebook/Cell.vue'
import { createCodeCell, createMarkdownCell, type CellData } from '@/types/notebook'
import type { KernelPlugin } from '@/kernels/types'

enableAutoUnmount(afterEach)

// Keep the notebook, cells and dropdowns mounted. Replace just CodeMirror with
// a textarea so keyboard events follow the same bubbling path in jsdom.
const editor = {
  props: ['modelValue', 'editable'],
  emits: ['update:modelValue', 'focus', 'blur'],
  template: `<textarea :value="modelValue" :readonly="!editable"
    @input="$emit('update:modelValue', $event.target.value)"
    @focus="$emit('focus')" @blur="$emit('blur')" />`,
}

function setup(cells: CellData[], readOnly = false) {
  const start = vi.fn()
  const change = vi.fn()
  const select = vi.fn()
  const kernel: KernelPlugin = {
    id: 'pyodide', name: 'Local', languages: ['python'], status: 'idle',
    connect: vi.fn(), disconnect: vi.fn(), interrupt: vi.fn(), onStatusChange: () => () => {},
    async *execute(code) {
      yield { type: 'stream', name: 'stdout', text: code }
    },
  }
  const view = mount(Notebook, {
    attachTo: document.body,
    props: {
      initialData: { metadata: {}, cells }, readOnly, kernels: [kernel],
      onCellExecuteStart: start, onChange: change, onCellSelect: select,
    },
    global: { stubs: { CodeMirrorEditor: editor } },
  })
  return { view, api: view.vm, start, change, select }
}

it('leaves read-only notebooks unchanged when cell shortcuts are pressed', async () => {
  const code = createCodeCell('python', 'print(1)')
  const { api, change, start } = setup([code], true)
  await api.connectKernel({ type: 'pyodide' })
  for (const key of ['Enter', 'm', 'a', 'b', 'Delete', 'Backspace']) {
    api.focusCell(code.id)
    await fireEvent.keyDown(document.body, { key, shiftKey: key === 'Enter' })
  }
  await flushPromises()
  expect(start).not.toHaveBeenCalled()
  expect(change).not.toHaveBeenCalled()
  expect(api.getNotebookData().cells).toEqual([code])
})

it('keeps empty read-only notebooks free of editing controls', () => {
  const { view } = setup([], true)
  expect(view.text()).not.toContain('Add a cell')
  expect(view.findAll('button')).toHaveLength(0)
})

it('removes drag, cell actions and markdown editing when the notebook becomes read-only', async () => {
  const { view } = setup([createMarkdownCell('# Notes'), createCodeCell()])
  const heading = screen.getByRole('heading', { name: 'Notes' })
  await fireEvent.click(heading)
  await fireEvent.dblClick(heading)
  expect(view.findAll('textarea')).toHaveLength(2)
  await view.setProps({ readOnly: true })
  expect(view.findAll('textarea')).toHaveLength(1)
  expect(view.get('textarea').element.readOnly).toBe(true)
  expect(view.find('[title="Drag to reorder"]').exists()).toBe(false)
  expect(view.findAll('button')).toHaveLength(0)
  expect(screen.getByRole('heading', { name: 'Notes' })).toBeVisible()
})

it('prevents the overflow menu from bypassing a disconnected run button', async () => {
  const { view } = setup([createCodeCell()])
  expect(screen.getByTitle(/^Run cell/)).toBeDisabled()
  const actions = view.getComponent(Cell).get('[aria-label="Cell actions"]')
  await actions.trigger('click')
  await screen.findByRole('menuitem', { name: 'Duplicate' })
  expect(screen.queryByRole('menuitem', { name: 'Run cell' })).toBeNull()
})

it('does not treat browser Select All or a disconnected Shift+Enter as notebook commands', async () => {
  const code = createCodeCell()
  const { api, start } = setup([code])
  api.focusCell(code.id)
  await fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true })
  await fireEvent.keyDown(document.body, { key: 'Enter', shiftKey: true })
  await flushPromises()
  expect(start).not.toHaveBeenCalled()
  expect(api.getNotebookData().cells).toEqual([code])
})

it('switches language from the cell menu and discards results from the old runtime', async () => {
  const code = createCodeCell('python', 'value')
  const { api, view } = setup([code])
  await api.connectKernel({ type: 'pyodide' })
  await fireEvent.click(screen.getByTitle(/^Run cell/))
  await flushPromises()
  expect(view.get('pre').text()).toBe('value')
  const cell = view.getComponent(Cell)
  for (const [label, language] of [['R', 'r'], ['Python', 'python']]) {
    await cell.findAll('button[aria-haspopup=menu]')[0].trigger('click')
    await fireEvent.click(await screen.findByRole('menuitem', { name: label }))
    await flushPromises()
    expect(api.getCellData(code.id)).toMatchObject({
      source: 'value', language, outputs: [], executionCount: null, executionState: 'idle',
    })
    expect(view.find('pre').exists()).toBe(false)
  }
})

it('runs, duplicates and deletes through the actual menu without copying old output', async () => {
  const code = createCodeCell('python', 'print(1)')
  const { api, view, start } = setup([code])
  await api.connectKernel({ type: 'pyodide' })
  async function action(index: number, name: string) {
    const cell = view.findAllComponents(Cell)[index]
    await cell.get('[aria-label="Cell actions"]').trigger('click')
    await fireEvent.click(await screen.findByRole('menuitem', { name }))
    await flushPromises()
  }
  await action(0, 'Run cell')
  expect(start).toHaveBeenCalledWith(code.id)
  await action(0, 'Duplicate')
  const copy = api.getNotebookData().cells[1]
  expect(copy.id).not.toBe(code.id)
  expect(copy).toMatchObject({ source: code.source, outputs: [], executionCount: null })
  await action(1, 'Delete')
  expect(api.getNotebookData().cells).toHaveLength(1)
  expect(api.getCellData(code.id)).toMatchObject({ outputs: [{ type: 'stream', text: code.source }] })
})

it('keeps markdown edits through preview and duplicates markdown without code controls', async () => {
  const text = createMarkdownCell('Old text')
  const { view, api } = setup([text])
  const preview = screen.getByText('Old text')
  await fireEvent.click(preview)
  await fireEvent.dblClick(preview)
  const input = view.get('textarea')
  await input.trigger('focus')
  await input.setValue('# Summary')
  await input.trigger('blur')
  expect(screen.getByRole('heading', { name: 'Summary' })).toBeVisible()
  await view.getComponent(Cell).get('button[aria-haspopup=menu]').trigger('click')
  await fireEvent.click(await screen.findByRole('menuitem', { name: 'Duplicate' }))
  await flushPromises()
  expect(api.getNotebookData().cells.map(({ type, source }) => [type, source])).toEqual([
    ['markdown', '# Summary'], ['markdown', '# Summary'],
  ])
  expect(screen.queryByTitle(/^Run cell/)).toBeNull()
})

it('forwards source and selection while keeping typing shortcuts separate from cell commands', async () => {
  const code = createCodeCell('python', 'old')
  const { api, select, view, start } = setup([code])
  await api.connectKernel({ type: 'pyodide' })
  const input = view.get('textarea')
  await input.trigger('focus')
  expect(select).toHaveBeenCalledWith(code.id)
  await input.setValue('changed')
  await input.trigger('keydown', { key: 'Delete' })
  expect(api.getCellData(code.id)?.source).toBe('changed')
  await input.trigger('keydown', { key: 'Enter', shiftKey: true })
  await flushPromises()
  expect(view.get('pre').text()).toBe('changed')
  await input.trigger('keydown', { key: 'Escape' })
  await fireEvent.keyDown(document.body, { key: 'Enter', shiftKey: true })
  expect(start).toHaveBeenCalledOnce()
  await input.trigger('focus')
  await fireEvent.keyDown(document.body, { key: 'Enter', shiftKey: true })
  await flushPromises()
  expect(start).toHaveBeenCalledTimes(2)
})

it('stops at selection boundaries and uses Python for new cells next to markdown', async () => {
  const text = createMarkdownCell('Notes')
  const code = createCodeCell('r')
  const { api } = setup([text, code])
  const key = (key: string) => fireEvent.keyDown(document.body, { key })
  api.focusCell(code.id)
  await key('ArrowDown')
  await key('ArrowUp')
  await key('ArrowUp')
  await key('a')
  expect(api.getNotebookData().cells[0]).toMatchObject({ type: 'code', language: 'python' })
  api.focusCell(text.id)
  await key('b')
  expect(api.getNotebookData().cells[2]).toMatchObject({ type: 'code', language: 'python' })
  await key('Backspace')
  expect(api.getNotebookData().cells).toHaveLength(3)
  await key('Escape')
  await key('Delete')
  expect(api.getCellData(code.id)).toBeDefined()
  await api.runCellsBelow('missing')
})

it('adds R and markdown to an empty notebook and appends all three cell kinds from the footer', async () => {
  const { api, view } = setup([])
  const add = async (name: string) => {
    await view.findAll('button').find(button => button.text() === name)!.trigger('click')
  }
  await add('R')
  expect(api.getNotebookData().cells[0]).toMatchObject({ language: 'r' })
  api.setNotebookData({ metadata: {}, cells: [] })
  await nextTick()
  await add('Markdown')
  await add('Python')
  await add('R')
  await add('Markdown')
  expect(api.getNotebookData().cells).toMatchObject([
    { type: 'markdown' }, { language: 'python' }, { language: 'r' }, { type: 'markdown' },
  ])
})

it('reorders at the list boundaries and restores the order with undo and redo', async () => {
  const text = createMarkdownCell('Notes')
  const code = createCodeCell('r', 'summary(x)')
  const { api } = setup([text, code])
  const ids = () => api.getNotebookData().cells.map(cell => cell.id)
  expect(screen.getAllByTitle('Move up')[0]).toBeDisabled()
  expect(screen.getAllByTitle('Move down')[1]).toBeDisabled()
  await fireEvent.click(screen.getAllByTitle('Move up')[1])
  expect(ids()).toEqual([code.id, text.id])
  await fireEvent.click(screen.getByTitle(/^Undo/))
  expect(ids()).toEqual([text.id, code.id])
  await fireEvent.keyDown(document.body, { ctrlKey: true, shiftKey: true, key: 'z' })
  expect(ids()).toEqual([code.id, text.id])
  await fireEvent.click(screen.getAllByTitle('Move down')[0])
  expect(ids()).toEqual([text.id, code.id])
})

it('keeps unmodified conversion shortcuts idempotent and ignores modified letters', async () => {
  const markdown = createMarkdownCell('Notes')
  const code = createCodeCell('r')
  const { api, change } = setup([markdown, code])
  api.focusCell(markdown.id)
  await fireEvent.keyDown(document.body, { key: 'm' })
  await fireEvent.keyDown(document.body, { key: 'y', metaKey: true })
  api.focusCell(code.id)
  await fireEvent.keyDown(document.body, { key: 'y' })
  await fireEvent.keyDown(document.body, { key: 'b', altKey: true })
  expect(change).not.toHaveBeenCalled()
  expect(api.getNotebookData().cells).toEqual([markdown, code])
})

it.each(['Delete', 'a', 'm'])('keeps %s inside the open actions menu', async key => {
  const code = createCodeCell('python', 'draft')
  const { api, view } = setup([code])
  api.focusCell(code.id)
  const trigger = view.getComponent(Cell).get('[aria-label="Cell actions"]')
  await trigger.trigger('click')
  const item = await screen.findByRole('menuitem', { name: 'Duplicate' })
  expect(trigger.attributes('aria-expanded')).toBe('true')
  await fireEvent.keyDown(item, { key })
  expect(api.getNotebookData().cells).toEqual([code])
})

it('replaces the expanded preview with fresh output when a cell runs again', async () => {
  const code = createCodeCell('python', 'fresh result')
  code.outputs = [{ type: 'stream', name: 'stdout', text: 'x'.repeat(512000) + 'end of output' }]
  const { api, view } = setup([code])
  await fireEvent.click(screen.getByRole('button', { name: /Show more/ }))
  expect(view.get('pre').text()).toMatch(/end of output$/)
  await api.connectKernel({ type: 'pyodide' })
  await api.runCell(code.id)
  expect(view.get('pre').text()).toBe('fresh result')
  expect(screen.queryByRole('button', { name: /Show less|Show more/ })).toBeNull()
})

it('loads another document without reporting edits or retaining undo history', async () => {
  const { api, change } = setup([createMarkdownCell('Old')])
  api.addCell('code')
  change.mockClear()
  api.setNotebookData({ metadata: {}, cells: [createMarkdownCell('New')] })
  await nextTick()
  expect(change).not.toHaveBeenCalled()
  expect(api.canUndo()).toBe(false)
  expect(api.canRedo()).toBe(false)
  api.undo()
  expect(api.getNotebookData().cells[0].source).toBe('New')
})

it('inserts a cell in a gap and supports undo', async () => {
  const { api, view } = setup([createMarkdownCell('First'), createMarkdownCell('Last')])
  await view.get('[aria-label="Insert after cell 1"] button').trigger('click')
  expect(api.getNotebookData().cells).toMatchObject([{ source: 'First' }, { language: 'python' }, { source: 'Last' }])
  api.undo()
  expect(api.getNotebookData().cells).toHaveLength(2)
})
