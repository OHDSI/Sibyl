import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { createPinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import type { NotebookData } from '@trex/notebook'
import NotebookApp from '../src/NotebookApp.vue'
import NotebookEditorView from '../src/views/NotebookEditorView.vue'

// Keep the notebook's real state transitions, including onChange on programmatic
// loads, without starting kernels or rendering CodeMirror in happy-dom.
vi.mock('@trex/notebook', async () => {
  const { useNotebook } = await import('../../notebook/src/hooks/useNotebook')
  const { createEmptyNotebook } = await import('../../notebook/src/types/notebook')
  const { parseIpynb, serializeIpynb } = await import('../../notebook/src/utils/serialization')
  return {
    createEmptyNotebook, parseIpynb, serializeIpynb,
    PyodideKernel: class { async disconnect() {} },
    WebRKernel: class { async disconnect() {} },
    Notebook: defineComponent({
      name: 'Notebook',
      render: () => null,
      props: ['initialData', 'onChange'],
      setup(props) {
        const { actions, notebook } = useNotebook({
          initialData: props.initialData, onChange: props.onChange,
        })
        return {
          setNotebookData: actions.setNotebook,
          updateCellSource: actions.updateCellSource,
          getNotebookData: () => notebook.value,
        }
      },
    }),
  }
})

enableAutoUnmount(afterEach)
const initialUrl = location.href
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  history.replaceState(null, '', initialUrl)
})

const shell = defineComponent({
  setup: (_, { slots }) => () => h('div', slots.default?.()),
})

const content = (source: string): NotebookData => ({
  metadata: { title: 'Study' },
  cells: [{
    id: 'analysis', type: 'code', language: 'python', source,
    executionState: 'success', executionCount: 1,
    outputs: [{ type: 'stream', name: 'stdout', text: '42' }],
  }],
})
const original = {
  rowId: 'A', name: 'Study', description: 'Incidence', deletedAt: null,
  content: content('print(42)'), canEdit: true,
}
const other = { ...original, rowId: 'B', name: 'Study (copy)', content: content('print(7)') }
const firstCopy = { ...other, rowId: 'D', name: 'study (COPY) 1' }
const rows = (...nodes: typeof original[]) => Response.json({ data: { allNotebookDocuments: { nodes } } })
const saved = () => Response.json({
  data: { updateNotebookDocumentByRowId: { notebookDocument: { rowId: 'A' } } },
})

async function open(canEdit = true) {
  history.replaceState(null, '', '#/plugins/notebook-plugin/?open=A')
  const doc = { ...original, canEdit }
  const fetch = vi.fn<typeof window.fetch>()
    .mockResolvedValueOnce(rows(doc, other, firstCopy))
    .mockResolvedValueOnce(rows(doc))
  vi.stubGlobal('fetch', fetch)
  const send = vi.fn()
  const app = mount(NotebookApp, {
    props: { messageBus: { send } },
    global: { plugins: [createPinia()], stubs: { NotebookListView: true, VApp: shell, VMain: shell } },
  })
  await flushPromises()
  const editor = app.getComponent(NotebookEditorView)
  const notebook = editor.getComponent({ name: 'Notebook' }).vm as unknown as {
    updateCellSource: (id: string, source: string) => void
    getNotebookData: () => NotebookData
  }
  expect(notebook.getNotebookData()).toEqual(original.content)
  fetch.mockClear()

  async function edit(source = 'print(43)') {
    notebook.updateCellSource('analysis', source)
    await nextTick()
    expect(editor.text()).toContain('Unsaved')
  }
  async function click(label: string, inDialog = false) {
    const scope = inDialog ? app.get('[role=dialog]') : app
    const button = scope.findAll('button').find(b => b.text() === label)
    if (!button) throw new Error('Missing editor action ' + label)
    await button.trigger('click')
    await flushPromises()
  }
  function variables(index: number) {
    return JSON.parse(String(fetch.mock.calls[index][1]?.body)).variables
  }
  return { app, editor, notebook, send, fetch, edit, click, variables }
}

it.each([
  ['HTTP failure', () => new Response(null, { status: 503 }), 'graphql 503'],
  ['GraphQL error', () => Response.json({ errors: [{ message: 'Write failed' }] }), 'Write failed'],
  ['revoked ownership', () => Response.json({
    data: { updateNotebookDocumentByRowId: { notebookDocument: null } },
  }), 'read-only'],
] as const)('retains the draft and guards navigation after %s until a successful retry', async (_, failure, reason) => {
  const { app, editor, notebook, send, fetch, edit, click, variables } = await open()
  await edit()
  fetch.mockResolvedValueOnce(failure())
  await click('Save')
  expect(app.get('[data-severity=danger]').text()).toContain(reason)
  expect(editor.emitted('saved')).toBeUndefined()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(variables(0)).toMatchObject({ id: 'A', patch: { content: content('print(43)') } })

  await click('Studies')
  expect(send).not.toHaveBeenCalled()
  await click('Cancel', true)
  expect(notebook.getNotebookData()).toEqual(content('print(43)'))
  expect(location.hash).toContain('open=A')

  await edit('print(44)')
  fetch.mockResolvedValueOnce(saved()).mockResolvedValueOnce(rows(original, other))
  await click('Save')
  expect(variables(1)).toMatchObject({ id: 'A', patch: { content: content('print(44)') } })
  expect(editor.emitted('saved')).toEqual([['A']])
  expect(app.get('[data-severity=success]').text()).toContain('Notebook saved')
  expect(editor.text()).not.toContain('Unsaved')
  await click('Studies')
  expect(app.find('[role=dialog]').exists()).toBe(false)
  expect(send.mock.calls).toEqual([['navigation:request', { path: '/plugins/studies-plugin/' }]])
  expect(fetch).toHaveBeenCalledTimes(3)
})

it('changes the deep link only after discard is confirmed and the chosen notebook loads', async () => {
  const { app, notebook, fetch, edit, click, variables } = await open()
  await edit()
  await app.get('select').setValue('B')
  await click('Cancel', true)
  expect(app.get('select').element.value).toBe('A')
  expect(notebook.getNotebookData()).toEqual(content('print(43)'))
  expect(location.hash).toContain('open=A')
  expect(fetch).not.toHaveBeenCalled()

  await app.get('select').setValue('B')
  expect(fetch).not.toHaveBeenCalled()
  fetch.mockResolvedValueOnce(rows(other))
  await click('Discard changes', true)
  expect(fetch).toHaveBeenCalledOnce()
  expect(variables(0)).toEqual({ id: 'B' })
  expect(notebook.getNotebookData()).toEqual(other.content)
  expect(location.hash).toBe('#/plugins/notebook-plugin/?open=B')
})

it('keeps the original draft recoverable if the chosen notebook disappeared', async () => {
  const { app, notebook, fetch, edit, click, variables } = await open()
  await edit()
  await app.get('select').setValue('B')
  fetch.mockResolvedValueOnce(rows())
  await click('Discard changes', true)
  expect(app.get('[data-severity=danger]').text()).toContain('Notebook not found')
  expect(location.hash).toContain('open=A')
  expect(notebook.getNotebookData()).toEqual(content('print(43)'))
  fetch.mockResolvedValueOnce(saved()).mockResolvedValueOnce(rows(original))
  await click('Save')
  expect(variables(1)).toMatchObject({ id: 'A', patch: { content: content('print(43)') } })
})

it('retries a failed copy with the same available name and preserves the shared original', async () => {
  const { app, editor, notebook, fetch, edit, click, variables } = await open(false)
  await edit()
  fetch.mockResolvedValueOnce(Response.json({ errors: [{ message: 'Quota exceeded' }] }))
  await click('Save as copy')
  expect(app.get('[data-severity=danger]').text()).toContain('Quota exceeded')
  expect(editor.emitted('saved')).toBeUndefined()
  expect(location.hash).toContain('open=A')
  expect(notebook.getNotebookData()).toEqual(content('print(43)'))
  expect(editor.text()).toContain('Unsaved')

  const copy = { ...original, rowId: 'C', name: 'Study (copy) 2', content: content('print(43)') }
  fetch.mockResolvedValueOnce(Response.json({
    data: { createNotebookDocument: { notebookDocument: { rowId: 'C' } } },
  })).mockResolvedValueOnce(rows(original, other, firstCopy, copy)).mockResolvedValueOnce(rows(copy))
  await click('Save as copy')
  for (const i of [0, 1]) {
    expect(variables(i)).toEqual({ input: { notebookDocument: {
      name: copy.name, description: original.description, content: copy.content,
    } } })
  }
  expect(editor.emitted('saved')).toEqual([['C']])
  expect(location.hash).toContain('open=C')
  expect(editor.text()).not.toContain('Read-only')
  expect(notebook.getNotebookData()).toEqual(copy.content)
})

it('retains the saved title and edited cells when the details update fails', async () => {
  const { app, fetch, edit, click, variables } = await open()
  await edit()
  await app.get('[aria-label=Rename]').trigger('click')
  await app.get('[aria-label="Notebook Title"]').setValue('Renamed')
  fetch.mockResolvedValueOnce(Response.json({ errors: [{ message: 'Name taken' }] }))
  await click('Save', true)
  expect(app.get('[data-severity=danger]').text()).toContain('Name taken')
  expect(variables(0).patch.name).toBe('Renamed')
  fetch.mockResolvedValueOnce(saved()).mockResolvedValueOnce(rows(original, other))
  await click('Save')
  expect(variables(1)).toMatchObject({
    id: 'A', patch: { name: 'Study', description: 'Incidence', content: content('print(43)') },
  })
})

it('does not navigate or erase the draft when deletion is refused', async () => {
  const { app, notebook, send, fetch, edit, click, variables } = await open()
  await edit()
  await click('Delete')
  expect(fetch).not.toHaveBeenCalled()
  fetch.mockResolvedValueOnce(Response.json({ data: { updateNotebookDocumentByRowId: null } }))
  await click('Delete', true)
  expect(variables(0)).toMatchObject({ id: 'A', patch: { deletedAt: expect.any(String) } })
  expect(app.get('[data-severity=danger]').text()).toContain('read-only')
  expect(location.hash).toContain('open=A')
  expect(notebook.getNotebookData()).toEqual(content('print(43)'))
  await click('Studies')
  expect(send).not.toHaveBeenCalled()
  await click('Discard changes', true)
  expect(send).toHaveBeenCalledOnce()
  expect(fetch).toHaveBeenCalledOnce()
})

it('reports a malformed import without writing a new notebook or losing unsaved changes', async () => {
  const { app, editor, notebook, fetch, edit } = await open()
  await edit()
  const input = editor.get('input[type=file]')
  Object.defineProperty(input.element, 'files', { value: [new File(['{'], 'new.ipynb')] })
  await input.trigger('change')
  await flushPromises()
  expect(app.get('[data-severity=danger]').text()).toContain('Failed to import notebook')
  expect(fetch).not.toHaveBeenCalled()
  expect(editor.text()).toContain('Unsaved')
  expect(notebook.getNotebookData()).toEqual(content('print(43)'))
  expect(location.hash).toContain('open=A')
})

it('exports the latest draft and outputs for offline recovery after a failed save', async () => {
  const { editor, fetch, edit, click } = await open()
  await edit()
  fetch.mockResolvedValueOnce(new Response(null, { status: 503 }))
  await click('Save')

  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:backup')
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  await click('Export')
  const blob = create.mock.calls[0][0] as Blob
  expect(JSON.parse(await blob.text())).toMatchObject({
    cells: [{
      cell_type: 'code', source: 'print(43)', execution_count: 1,
      outputs: [{ output_type: 'stream', name: 'stdout', text: '42' }],
    }],
  })
  expect(download).toHaveBeenCalledOnce()
  expect(download.mock.contexts[0].download).toBe('Study.ipynb')
  expect(revoke).toHaveBeenCalledWith('blob:backup')
  expect(editor.text()).toContain('Unsaved')
  expect(fetch).toHaveBeenCalledOnce()
})

it('downloads the latest outputs separately from code and metadata', async () => {
  const { edit, click } = await open()
  await edit()
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:outputs')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  await click('Download outputs')
  const blob = create.mock.calls[0][0] as Blob
  expect(JSON.parse(await blob.text())).toEqual([{ cell: 1, outputs: [{ type: 'stream', name: 'stdout', text: '42' }] }])
  expect(download.mock.contexts[0].download).toBe('Study-outputs.json')
})
