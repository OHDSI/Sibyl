import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/vue'
import NotebookToolbar from '@/components/notebook/NotebookToolbar.vue'

describe('NotebookToolbar', () => {
  it('renders Add Cell and Run All', () => {
    render(NotebookToolbar, {
      props: { kernelStatus: 'idle', isExecuting: false, canUndo: false, canRedo: false },
    })
    expect(screen.getByText('Add Cell')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Run All' })).toBeInTheDocument()
  })

  it('shows Stop while executing', () => {
    render(NotebookToolbar, {
      props: { kernelStatus: 'busy', isExecuting: true, canUndo: false, canRedo: false },
    })
    expect(screen.getByText('Stop')).toBeInTheDocument()
  })
})

const kernels = [
  { id: 'py', name: 'Pyodide', languages: ['python'] as const },
  { id: 'r', name: 'WebR', languages: ['r'] as const },
]
const controls = { canUndo: true, canRedo: true, isExecuting: false, availableKernels: kernels }

it('routes history, execution and kernel changes to the notebook', async () => {
  const { emitted, rerender } = render(NotebookToolbar, {
    props: { ...controls, activeKernelId: 'py', kernelStatus: 'idle', kernelStatuses: new Map([['py', 'idle'], ['r', 'error']]) },
  })
  expect(screen.getByText('R').parentElement?.querySelector('.bg-destructive')).toBeTruthy()
  await fireEvent.click(screen.getByTitle(/^Undo/))
  await fireEvent.click(screen.getByTitle(/^Redo/))
  await fireEvent.click(screen.getByRole('button', { name: 'Run All' }))
  await fireEvent.click(screen.getByRole('button', { name: 'Pyodide' }))
  await fireEvent.click(await screen.findByText('WebR'))
  expect(emitted().kernelChange).toEqual([['r']])
  await rerender({ isExecuting: true, kernelStatus: 'busy' })
  await fireEvent.click(screen.getByText('Stop'))
  for (const event of ['undo', 'redo', 'runAllCells', 'interruptExecution']) {
    expect(emitted()[event]).toHaveLength(1)
  }
})

it.each([
  { name: 'Python', event: 'addCodeCell', args: ['python'] },
  { name: 'R', event: 'addCodeCell', args: ['r'] },
  { name: 'Markdown', event: 'addMarkdownCell', args: [] },
])('adds a $name cell from the menu', async ({ name, event, args }) => {
  const { emitted } = render(NotebookToolbar, { props: { ...controls, kernelStatus: 'idle' } })
  await fireEvent.click(screen.getByRole('button', { name: 'Add Cell' }))
  await fireEvent.click(await screen.findByText(name + ' Cell'))
  expect(emitted()[event]).toEqual([args])
})

it('explains unavailable kernels and disables Run All until ready', async () => {
  const { rerender } = render(NotebookToolbar, { props: { ...controls, kernelStatus: 'disconnected' } })
  expect(screen.getByTitle(/first cell/)).toHaveTextContent('Not connected')
  await rerender({ kernelStatus: 'error' })
  expect(screen.getByTitle(/try again/)).toHaveTextContent('Failed to start')
  expect(screen.getByRole('button', { name: 'Run All' })).toBeDisabled()
  await rerender({ kernelStatus: 'idle' })
  expect(screen.getByText('Ready')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Run All' })).toBeEnabled()
})

it('keeps unavailable history actions disabled and restores them independently', async () => {
  const { rerender } = render(NotebookToolbar, {
    props: { ...controls, kernelStatus: 'idle', canUndo: false, canRedo: false },
  })
  const undo = screen.getByRole('button', { name: /^Undo/ })
  const redo = screen.getByRole('button', { name: /^Redo/ })
  expect(undo).toBeDisabled()
  expect(redo).toBeDisabled()
  await rerender({ canUndo: true })
  expect(undo).toBeEnabled()
  expect(redo).toBeDisabled()
})

it('prevents kernel switching during execution and exposes the language choices when idle', async () => {
  const { rerender } = render(NotebookToolbar, {
    props: { ...controls, kernelStatus: 'busy', activeKernelId: 'r' },
  })
  const trigger = screen.getByRole('button', { name: 'WebR' })
  expect(trigger).toBeDisabled()
  await rerender({ kernelStatus: 'idle' })
  await fireEvent.click(trigger)
  expect(await screen.findByRole('menuitem', { name: /Pyodide/ })).toHaveTextContent('python')
  expect(screen.getByRole('menuitem', { name: /WebR/ })).toHaveTextContent('r')
})
