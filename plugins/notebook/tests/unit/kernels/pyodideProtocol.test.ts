import { afterEach, expect, it, vi } from 'vitest'
import { loadPyodide } from 'pyodide'
import { PyodideKernel } from '@/kernels/pyodide/PyodideKernel'
import type { WorkerRequest, WorkerResponse } from '@/kernels/pyodide/pyodide-worker'

vi.mock('pyodide', () => ({ loadPyodide: vi.fn() }))

const config = { type: 'pyodide', indexUrl: '/python/' } as const

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
  vi.resetModules()
})

// Connect the actual kernel and worker handlers in memory. Pyodide is the only
// runtime dependency replaced, so requests and replies must agree on cell IDs.
async function harness() {
  const install = vi.fn()
  const runtime = {
    globals: { set: vi.fn(), delete: vi.fn() },
    loadPackage: vi.fn(),
    loadPackagesFromImports: vi.fn(),
    pyimport: vi.fn(() => ({ install })),
    runPython: vi.fn((code: string) => {
      if (code.includes('find_imports')) return { toJs: () => [], destroy: vi.fn() }
    }),
    runPythonAsync: vi.fn(),
  }
  vi.mocked(loadPyodide).mockResolvedValue(runtime as unknown as Awaited<ReturnType<typeof loadPyodide>>)

  const replies: WorkerResponse[] = []
  const scope = {
    location: window.location,
    onmessage: undefined as unknown as (event: { data: WorkerRequest }) => Promise<void>,
    postMessage(data: WorkerResponse) {
      replies.push(data)
      const event = new MessageEvent('message', { data })
      worker.dispatchEvent(event)
      worker.onmessage(event)
    },
  }
  class LocalWorker extends EventTarget {
    onmessage!: (event: MessageEvent) => void
    terminate = vi.fn()
    constructor() {
      super()
      worker = this
    }
    postMessage(data: WorkerRequest) {
      return scope.onmessage({ data })
    }
  }
  let worker: LocalWorker
  vi.stubGlobal('Worker', LocalWorker)
  vi.stubGlobal('self', scope)
  await import('@/kernels/pyodide/pyodide-worker')
  const kernel = new PyodideKernel()
  const execute = (code: string) => Array.fromAsync(kernel.execute(code, 'python'))
  return { kernel, execute, runtime, install, replies, scope, worker: () => worker }
}

it('finishes an empty cell without invoking Python and accepts the next cell', async () => {
  const { kernel, execute, runtime } = await harness()
  await kernel.connect(config)
  vi.useFakeTimers()
  const completed = vi.fn()
  const blank = execute('').then(completed)
  await vi.advanceTimersByTimeAsync(100)
  expect(completed).toHaveBeenCalledWith([])
  await blank
  expect(runtime.runPythonAsync).not.toHaveBeenCalled()
  runtime.runPythonAsync.mockResolvedValueOnce(42)
  const next = execute('6 * 7')
  await vi.advanceTimersByTimeAsync(100)
  expect(await next).toEqual([{ type: 'execute_result', executionCount: 0, data: { 'text/plain': '42' } }])
  expect(kernel.status).toBe('idle')
})

it('initializes once and keeps optional setup failures from blocking Python', async () => {
  const { kernel, execute, runtime, install, worker } = await harness()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  install.mockRejectedValueOnce(new Error('package unavailable'))
  runtime.runPython.mockImplementationOnce(() => undefined) // figure helper
    .mockImplementationOnce(() => { throw new Error('builder unavailable') })
    .mockImplementationOnce(() => { throw new Error('environment unavailable') })

  const first = kernel.connect({
    ...config, preloadPackages: ['optional', 'pandas'], envVars: { PROJECT: 'study', SITE: 'east' },
  })
  await kernel.connect(config)
  await first
  await worker().postMessage({ type: 'init', id: 'duplicate' })
  expect(loadPyodide).toHaveBeenCalledOnce()
  expect(loadPyodide).toHaveBeenCalledWith(expect.objectContaining({ indexURL: '/python/' }))
  expect(runtime.pyimport).toHaveBeenCalledWith('micropip')
  expect(install.mock.calls).toEqual([['optional'], ['pandas']])
  expect(runtime.runPython).toHaveBeenCalledWith(expect.stringContaining("os.environ['SITE'] = '''east'''"))
  expect(warn.mock.calls.map(([label]) => label)).toEqual([
    'Failed to install optional:', 'Failed to load Strategus spec builder:', 'Failed to set environment variables:',
  ])
  expect(kernel.status).toBe('idle')
  runtime.runPythonAsync.mockResolvedValueOnce(null)
  expect(await execute('pass')).toEqual([])
})

it('recovers from a failed startup with a fresh worker and ignores output outside a cell', async () => {
  const { kernel, execute, runtime, replies, worker } = await harness()
  vi.mocked(loadPyodide).mockRejectedValueOnce('cannot load runtime')
  await expect(kernel.connect(config)).rejects.toThrow('cannot load runtime')
  expect(kernel.status).toBe('error')
  const failed = worker()
  await kernel.connect(config)
  expect(failed.terminate).toHaveBeenCalledOnce()
  const { stdout, stderr } = vi.mocked(loadPyodide).mock.calls[1][0]!
  stdout!('startup noise')
  stderr!('startup warning')
  runtime.runPythonAsync.mockImplementationOnce(async () => {
    stdout!('report')
    stderr!('warning')
    return undefined
  })
  expect(await execute('print_report()')).toEqual([
    { type: 'stream', name: 'stdout', text: 'report' },
    { type: 'stream', name: 'stderr', text: 'warning' },
  ])
  stdout!('late')
  stderr!('late warning')
  expect(replies.filter(m => m.type === 'stdout' || m.type === 'stderr').map(m => m.data))
    .toEqual(['report', 'warning'])
})

it('uses the fallback import loader and renders figures once without a redundant text result', async () => {
  const { kernel, execute, runtime } = await harness()
  await kernel.connect(config)
  const figures = { toJs: () => ['first', 'second'], destroy: vi.fn() }
  runtime.runPython.mockImplementationOnce(() => { throw new Error('find_imports unavailable') })
    .mockImplementationOnce(() => { throw new Error('no backend') })
  runtime.runPythonAsync.mockResolvedValueOnce('<matplotlib.figure.Figure>')
    .mockResolvedValueOnce(figures)
  expect(await execute('plot()')).toEqual([
    { type: 'display_data', data: { 'image/png': 'first' } },
    { type: 'display_data', data: { 'image/png': 'second' } },
  ])
  expect(runtime.loadPackagesFromImports).toHaveBeenCalledWith('plot()')
  expect(figures.destroy).toHaveBeenCalledOnce()
})

it('falls back to micropip before retrying the original code', async () => {
  const { kernel, execute, runtime } = await harness()
  await kernel.connect(config)
  runtime.loadPackage.mockRejectedValueOnce(new Error('not bundled'))
  runtime.runPythonAsync.mockRejectedValueOnce(new Error("No module named 'example'"))
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(12)
  expect(await execute('example.answer()')).toEqual([
    { type: 'stream', name: 'stderr', text: 'Installing example...' },
    { type: 'execute_result', executionCount: 0, data: { 'text/plain': '12' } },
  ])
  expect(runtime.runPythonAsync.mock.calls.map(([code]) => code)).toEqual([
    'example.answer()', 'import micropip; await micropip.install("example")',
    'example.answer()', '_capture_open_figures()',
  ])
})

it('reports the original import error if neither installer succeeds, then accepts a new request', async () => {
  const { kernel, execute, runtime } = await harness()
  await kernel.connect(config)
  const missing = "No module named 'PIL'"
  runtime.loadPackage.mockRejectedValueOnce(new Error('not bundled'))
  runtime.runPythonAsync.mockRejectedValueOnce(missing).mockRejectedValueOnce(new Error('offline'))
  expect(await execute('import PIL')).toEqual([
    { type: 'stream', name: 'stderr', text: 'Installing Pillow...' },
    { type: 'error', ename: 'Error', evalue: missing, traceback: [] },
  ])
  expect(kernel.status).toBe('idle')
  runtime.runPythonAsync.mockResolvedValueOnce(3)
  expect(await execute('1 + 2')).toMatchObject([{ type: 'execute_result', data: { 'text/plain': '3' } }])
})

it('bounds repeated missing-import retries and returns the original traceback', async () => {
  const { kernel, execute, runtime } = await harness()
  await kernel.connect(config)
  const failure = new Error("No module named 'yaml'")
  runtime.runPythonAsync.mockRejectedValue(failure)
  const outputs = await execute('import yaml')
  expect(runtime.loadPackage).toHaveBeenCalledTimes(5)
  expect(runtime.runPythonAsync).toHaveBeenCalledTimes(6)
  expect(outputs.at(-1)).toEqual({
    type: 'error', ename: 'Error', evalue: failure.message, traceback: failure.stack!.split('\n'),
  })
  expect(kernel.status).toBe('idle')
})

it('discards stale cell replies and retains a valid result when repr and figure capture fail', async () => {
  const { kernel, execute, runtime, scope } = await harness()
  await kernel.connect(config)
  runtime.runPython.mockImplementationOnce(() => ({ toJs: () => [], destroy: vi.fn() }))
    .mockImplementationOnce(() => undefined)
    .mockImplementationOnce(() => { throw new Error('no repr') })
  runtime.runPythonAsync.mockImplementationOnce(async () => {
    for (const type of ['stderr', 'display_data', 'result', 'error'] as const) {
      scope.postMessage({ id: 'obsolete', type, data: {} })
    }
    return 'answer'
  }).mockRejectedValueOnce(new Error('no matplotlib'))
  expect(await execute('answer')).toEqual([
    { type: 'execute_result', executionCount: 0, data: { 'text/plain': 'answer' } },
  ])
})

it('surfaces browser worker startup failures and allows cleanup before connecting', async () => {
  const kernel = new PyodideKernel()
  await kernel.interrupt()
  await kernel.disconnect()
  vi.stubGlobal('Worker', class { constructor() { throw new Error('worker creation blocked') } })
  await expect(kernel.connect(config)).rejects.toThrow('worker creation blocked')
  expect(kernel.status).toBe('error')

  vi.stubGlobal('Worker', class extends EventTarget {
    onerror!: (event: ErrorEvent) => void
    postMessage() {
      this.onerror(new ErrorEvent('error', { message: 'worker script missing' }))
    }
  })
  await expect(kernel.connect(config)).rejects.toThrow('Worker error: worker script missing')
  expect(kernel.status).toBe('error')
})

it('reports a useful startup error even when the loader supplies no reason', async () => {
  const { kernel } = await harness()
  vi.mocked(loadPyodide).mockRejectedValueOnce(new Error())
  await expect(kernel.connect(config)).rejects.toThrow('Failed to initialize Pyodide')
  expect(kernel.status).toBe('error')
})

it('does not start or complete a cell for an interrupt received while idle', async () => {
  const { kernel, worker, runtime, replies } = await harness()
  await kernel.connect(config)
  const count = replies.length
  await worker().postMessage({ type: 'interrupt', id: 'stale' })
  expect(replies).toHaveLength(count)
  expect(runtime.runPythonAsync).not.toHaveBeenCalled()
  expect(kernel.status).toBe('idle')
})
