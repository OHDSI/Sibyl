import { describe, it, expect, vi } from 'vitest'
import { withSetup } from '../../helpers/withSetup'
import { useCellExecution } from '@/hooks/useCellExecution'
import type { KernelPlugin, KernelStatus, KernelOutput } from '@/kernels/types'

function streamKernel(text: string): KernelPlugin {
  return {
    id: 'pyodide',
    name: 'Pyodide',
    languages: ['python'],
    status: 'idle' as KernelStatus,
    async connect() {},
    async disconnect() {},
    async *execute(): AsyncIterable<KernelOutput> {
      yield { type: 'stream', name: 'stdout', text }
    },
    async interrupt() {},
    onStatusChange() {
      return () => {}
    },
  }
}

describe('useCellExecution', () => {
  it('appends stream output and sets success state', async () => {
    const appended: KernelOutput[] = []
    const states: string[] = []
    const [api] = withSetup(() =>
      useCellExecution({
        kernel: streamKernel('hello\n'),
        onCellOutputAppend: (_id, o) => appended.push(o as KernelOutput),
        onCellExecutionStateChange: (_id, s) => states.push(s),
      })
    )
    await api.executeCell('cell-1', 'print("hello")', 'python')
    expect(appended.some((o) => o.type === 'stream')).toBe(true)
    expect(states).toContain('running')
    expect(states).toContain('success')
  })

  it('throws NoKernelError when no kernel', async () => {
    const [api] = withSetup(() => useCellExecution({ kernel: null }))
    await expect(api.executeCell('c', 'x', 'python')).rejects.toThrow()
  })

  it('interrupts the live kernel from getKernel even when static kernel was null', async () => {
    let interrupted = false
    const live: KernelPlugin = {
      id: 'pyodide',
      name: 'Pyodide',
      languages: ['python'],
      status: 'idle' as KernelStatus,
      async connect() {},
      async disconnect() {},
      async *execute(): AsyncIterable<KernelOutput> {},
      async interrupt() {
        interrupted = true
      },
      onStatusChange() {
        return () => {}
      },
    }
    const [api] = withSetup(() => useCellExecution({ kernel: null, getKernel: () => live }))
    await api.interruptExecution()
    expect(interrupted).toBe(true)
  })
})

const cells = [
  { id: 'one', code: 'x', language: 'python' as const },
  { id: 'two', code: 'y', language: 'python' as const },
]

it('interrupts the language-specific kernel, skips queued work and permits a fresh Run All', async () => {
  const fallback = streamKernel('fallback')
  const python = streamKernel('ok')
  const finish = Promise.withResolvers<void>()
  const started = vi.fn()
  const ended = vi.fn()
  const output = vi.fn()
  const normal = python.execute
  python.execute = async function* () {
    await finish.promise
    yield { type: 'stream', name: 'stdout', text: 'late' }
  }
  python.interrupt = vi.fn(async () => finish.resolve())
  const api = useCellExecution({
    kernel: fallback, getKernelForLanguage: () => python,
    onCellExecutionStart: started, onCellExecutionEnd: ended, onCellOutputAppend: output,
  })
  const running = api.executeCells(cells)
  expect(api.executionQueue.value).toEqual(['two'])
  await api.interruptExecution()
  finish.resolve()
  await running
  expect(python.interrupt).toHaveBeenCalledOnce()
  expect(output).not.toHaveBeenCalled()
  expect(ended.mock.calls).toEqual([['one', false]])
  python.execute = normal
  await api.executeCells(cells)
  expect(started.mock.calls.flat()).toEqual(['one', 'one', 'two'])
  expect(api.executionQueue.value).toEqual([])
})

it('times out a stuck cell and drops its output even after the next run starts', async () => {
  vi.useFakeTimers()
  try {
    const finish = Promise.withResolvers<void>()
    const kernel = streamKernel('ok')
    const normal = kernel.execute
    kernel.execute = async function* () {
      await finish.promise
      yield { type: 'stream', name: 'stdout', text: 'late' }
    }
    const output = vi.fn()
    const api = useCellExecution({ kernel, executionTimeout: 1000, onCellOutputAppend: output })
    const running = api.executeCells(cells)
    await vi.advanceTimersByTimeAsync(1000)
    await running
    expect(output.mock.calls).toMatchObject([['one', { type: 'error', ename: 'ExecutionTimeoutError' }]])
    kernel.execute = normal
    await api.executeCells(cells)
    finish.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(output.mock.calls.map(([, item]) => item.text)).toEqual([undefined, 'ok', 'ok'])
  } finally {
    vi.useRealTimers()
  }
})

it('cleans the queue after a disconnected kernel rejects a run', async () => {
  const api = useCellExecution({ kernel: { ...streamKernel(''), status: 'disconnected' } })
  await expect(api.executeCells(cells)).rejects.toThrow('not ready')
  expect(api.executionQueue.value).toEqual([])
})
