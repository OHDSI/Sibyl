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

it('routes mixed-language results in order and numbers outputs across kernels', async () => {
  const python = streamKernel('fallback')
  const r = { ...streamKernel(''), id: 'webr', languages: ['r'] as const }
  const plot = { type: 'display_data', data: { 'image/png': 'abcd' }, metadata: { width: 100 } } as const
  const result = { type: 'execute_result', executionCount: 1, data: { 'text/plain': '42' }, metadata: {} } as const
  r.execute = async function* () {
    yield { type: 'status', state: 'busy' }
    yield plot
    yield result
    yield { type: 'status', state: 'idle' }
  }
  python.execute = async function* () { yield result }

  const output = vi.fn()
  const count = vi.fn()
  const clear = vi.fn()
  const end = vi.fn()
  const api = useCellExecution({
    kernel: null,
    getKernelForLanguage: language => language === 'r' ? r : null,
    getKernel: () => python,
    executionTimeout: 0,
    onCellOutputAppend: output,
    onCellExecutionCountSet: count,
    onCellOutputsClear: clear,
    onCellExecutionEnd: end,
  })
  await api.executeCells([
    { id: 'plot', code: 'plot(42); 42', language: 'r' },
    { id: 'value', code: '42', language: 'python' },
  ])
  const first = count.mock.calls[0][1]
  expect(count.mock.calls).toEqual([['plot', first], ['value', first + 1]])
  expect(clear.mock.calls).toEqual([['plot'], ['value']])
  expect(clear.mock.invocationCallOrder[0]).toBeLessThan(output.mock.invocationCallOrder[0])
  expect(output.mock.calls).toEqual([
    ['plot', plot],
    ['plot', { ...result, executionCount: first }],
    ['value', { ...result, executionCount: first + 1 }],
  ])
  expect(end.mock.calls).toEqual([['plot', true], ['value', true]])
})

it('keeps a kernel error visible after idle and clears it before a successful retry', async () => {
  const kernel = streamKernel('recovered')
  const normal = kernel.execute
  const error: KernelOutput = { type: 'error', ename: 'ValueError', evalue: 'missing cohort', traceback: ['line 2'] }
  kernel.execute = async function* () {
    yield error
    yield { type: 'status', state: 'idle' }
  }
  const end = vi.fn()
  const state = vi.fn()
  const outputs: unknown[] = []
  const api = useCellExecution({
    kernel,
    onCellOutputAppend: (_, output) => outputs.push(output),
    onCellOutputsClear: () => { outputs.length = 0 },
    onCellExecutionStateChange: state,
    onCellExecutionEnd: end,
  })
  await api.executeCell('x', 'bad()', 'python')
  expect(outputs).toEqual([error])
  expect(state).toHaveBeenLastCalledWith('x', 'error')
  kernel.execute = normal
  await api.executeCell('x', 'fixed()', 'python')
  expect(outputs).toEqual([{ type: 'stream', name: 'stdout', text: 'recovered' }])
  expect(state).toHaveBeenLastCalledWith('x', 'success')
  expect(end.mock.calls).toEqual([['x', false], ['x', true]])
})

it.each([
  [new TypeError('bad input'), 'TypeError', 'bad input', expect.arrayContaining([expect.stringContaining('TypeError: bad input')])],
  ['kernel lost', 'Error', 'kernel lost', []],
] as const)('turns a thrown %s into a cell failure and releases the active cell', async (reason, ename, evalue, trace) => {
  const kernel = streamKernel('')
  kernel.execute = () => { throw reason }
  const output = vi.fn()
  const end = vi.fn()
  const api = useCellExecution({ kernel, onCellOutputAppend: output, onCellExecutionEnd: end })
  await api.executeCell('x', 'run()', 'python')
  expect(output).toHaveBeenCalledWith('x', {
    type: 'error', ename, evalue, traceback: trace,
  })
  expect(end).toHaveBeenCalledWith('x', false)
  expect(api.isExecuting.value).toBe(false)
  expect(api.executingCellId.value).toBeNull()
})

it('notifies the host which cell needs a kernel without starting execution', async () => {
  const onNoKernel = vi.fn()
  const start = vi.fn()
  const api = useCellExecution({ kernel: null, onNoKernel, onCellExecutionStart: start })
  expect(api.isExecuting.value).toBe(false)
  expect(api.executionQueue.value).toEqual([])
  await expect(api.executeCell('pending', '42', 'r')).rejects.toMatchObject({
    name: 'NoKernelError', message: 'No kernel connected. Please select a kernel to run code.',
  })
  expect(onNoKernel).toHaveBeenCalledWith('pending')
  expect(start).not.toHaveBeenCalled()
  await api.interruptExecution()
  expect(api.executionQueue.value).toEqual([])
})

it('reports timeout in seconds, cancels the worker and clears the running state', async () => {
  vi.useFakeTimers()
  const finish = Promise.withResolvers<void>()
  try {
    const kernel = streamKernel('')
    kernel.execute = async function* () { await finish.promise }
    kernel.interrupt = vi.fn(async () => {})
    const output = vi.fn()
    const state = vi.fn()
    const api = useCellExecution({
      kernel, executionTimeout: 2000, onCellOutputAppend: output, onCellExecutionStateChange: state,
    })
    const run = api.executeCell('slow', 'long_task()', 'python')
    expect(api.isExecuting.value).toBe(true)
    expect(api.executingCellId.value).toBe('slow')
    await vi.advanceTimersByTimeAsync(2000)
    await run
    expect(kernel.interrupt).toHaveBeenCalledOnce()
    expect(output).toHaveBeenCalledWith('slow', {
      type: 'error', ename: 'ExecutionTimeoutError', evalue: 'Execution timed out after 2 seconds',
      traceback: ['Execution was automatically cancelled due to timeout.'],
    })
    expect(state.mock.calls).toEqual([['slow', 'running'], ['slow', 'error']])
    expect(api.executingCellId.value).toBeNull()
    expect(api.isExecuting.value).toBe(false)
  } finally {
    finish.resolve()
    vi.useRealTimers()
  }
})

it('accepts a busy kernel and releases its timeout even without output callbacks', async () => {
  vi.useFakeTimers()
  try {
    const kernel = { ...streamKernel('hello'), status: 'busy' as const, interrupt: vi.fn(async () => {}) }
    const end = vi.fn()
    const api = useCellExecution({ kernel, onCellExecutionEnd: end, executionTimeout: 500 })
    await api.executeCell('queued', 'print("hello")', 'python')
    await vi.advanceTimersByTimeAsync(500)
    expect(kernel.interrupt).not.toHaveBeenCalled()
    expect(end).toHaveBeenCalledWith('queued', true)
  } finally {
    vi.useRealTimers()
  }
})
