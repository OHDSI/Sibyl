import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/vue'
import NotebookToolbar from '@/components/notebook/NotebookToolbar.vue'

describe('NotebookToolbar', () => {
  it('renders Add Cell and Run All', () => {
    render(NotebookToolbar, {
      props: { kernelStatus: 'idle', isExecuting: false, canUndo: false, canRedo: false },
    })
    expect(screen.getByText('Add Cell')).toBeInTheDocument()
    expect(screen.getByText('Run All')).toBeInTheDocument()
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
  await fireEvent.click(screen.getByText('Run All'))
  await fireEvent.keyDown(screen.getByText('Pyodide'), { key: 'Enter' })
  await fireEvent.click(await screen.findByText('WebR'))
  expect(emitted().kernelChange).toEqual([['r']])
  await rerender({ isExecuting: true, kernelStatus: 'busy' })
  await fireEvent.click(screen.getByText('Stop'))
  for (const event of ['undo', 'redo', 'runAllCells', 'interruptExecution']) {
    expect(emitted()[event]).toHaveLength(1)
  }
})

it.each(['Python', 'R', 'Markdown'])('adds a %s cell from the menu', async name => {
  const { emitted } = render(NotebookToolbar, { props: { ...controls, kernelStatus: 'idle' } })
  await fireEvent.keyDown(screen.getByText('Add Cell'), { key: 'Enter' })
  await fireEvent.click(await screen.findByText(name + ' Cell'))
  if (name === 'Markdown') expect(emitted().addMarkdownCell).toHaveLength(1)
  else expect(emitted().addCodeCell).toEqual([[name.toLowerCase()]])
})

it('explains unavailable kernels and disables Run All until ready', async () => {
  const { rerender } = render(NotebookToolbar, { props: { ...controls, kernelStatus: 'disconnected' } })
  expect(screen.getByTitle(/first cell/)).toHaveTextContent('Not connected')
  await rerender({ kernelStatus: 'error' })
  expect(screen.getByTitle(/try again/)).toHaveTextContent('Failed to start')
  expect(screen.getByText('Run All')).toBeDisabled()
  await rerender({ kernelStatus: 'idle' })
  expect(screen.getByText('Ready')).toBeInTheDocument()
  expect(screen.getByText('Run All')).toBeEnabled()
})
