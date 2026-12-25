import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/vue'
import { nextTick } from 'vue'
import Notebook from '@/components/notebook/Notebook.vue'
import type { NotebookData } from '@/types/notebook'

const data: NotebookData = { metadata: { title: 'T' }, cells: [] }

describe('Notebook', () => {
  it('shows the empty state with add buttons', () => {
    render(Notebook, { props: { initialData: data } })
    expect(screen.getByText('Start your notebook')).toBeInTheDocument()
  })

  it('adds a cell when an empty-state button is clicked', async () => {
    render(Notebook, { props: { initialData: data } })
    await fireEvent.click(screen.getByRole('button', { name: /Python/ }))
    await nextTick()
    // The empty-state prompt disappears once a cell exists
    expect(screen.queryByText('Add your first cell')).toBeNull()
  })
})

it('edits, moves and restores cells through the public editor API and keyboard shortcuts', async () => {
  const { mount } = await import('@vue/test-utils')
  const editor = mount(Notebook, { props: { initialData: data } })
  const api = editor.vm
  try {
    const first = api.addCell('code', 0, 'r')
    const second = api.addCell('markdown', 1)
    api.updateCellSource(first, 'summary(x)')
    api.focusCell(first)
    const key = (key: string, ctrlKey = false) =>
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true }))
    key('ArrowDown')
    key('Delete')
    expect(api.getCellData(second)).toBeUndefined()
    expect(api.canUndo()).toBe(true)
    key('z', true)
    expect(api.getCellData(second)?.type).toBe('markdown')
    key('y', true)
    expect(api.getCellData(second)).toBeUndefined()
    api.undo()
    api.moveCell(second, 0)
    expect(api.getNotebookData().cells.map(cell => cell.id)).toEqual([second, first])
    expect(api.getCellData(first)?.source).toBe('summary(x)')
    api.focusCell(first)
    key('a')
    expect(api.getNotebookData().cells[1]).toMatchObject({ type: 'code', language: 'r' })
  } finally {
    editor.unmount()
  }
})
