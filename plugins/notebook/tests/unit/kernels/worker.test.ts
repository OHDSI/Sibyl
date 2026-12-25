import { afterEach, expect, it, vi } from 'vitest'
import { loadPyodide } from 'pyodide'
import type { WorkerRequest } from '@/kernels/pyodide/pyodide-worker'

vi.mock('pyodide', () => ({ loadPyodide: vi.fn() }))

afterEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

async function worker() {
  const postMessage = vi.fn()
  const scope = { postMessage, onmessage: undefined as unknown as (event: { data: WorkerRequest }) => Promise<void> }
  vi.stubGlobal('self', scope)
  await import('@/kernels/pyodide/pyodide-worker')
  return {
    send: (data: WorkerRequest) => scope.onmessage({ data }),
    messages: () => postMessage.mock.calls.map(([message]) => message),
  }
}

it('reports initialization errors and rejects execution without a runtime', async () => {
  vi.mocked(loadPyodide).mockRejectedValue(new Error('offline'))
  const { send, messages } = await worker()
  await send({ type: 'init', id: 'init' })
  await send({ type: 'execute', id: 'a', code: '1' })
  expect(messages().filter(m => m.type === 'error')).toMatchObject([
    { id: '', data: { ename: 'InitializationError', evalue: 'offline' } },
    { id: 'a', data: { ename: 'NotInitializedError' } },
  ])
})

it('retries missing imports, emits results and frees Python proxies', async () => {
  const imports = { toJs: () => ['numpy'], destroy: vi.fn() }
  const figures = { toJs: () => ['base64'], destroy: vi.fn() }
  const runtime = {
    globals: { set: vi.fn(), delete: vi.fn() },
    runPython: vi.fn((code: string) => code.includes('find_imports') ? imports : undefined),
    loadPackage: vi.fn(),
    runPythonAsync: vi.fn()
      .mockRejectedValueOnce(new Error("No module named 'yaml'"))
      .mockResolvedValueOnce(42)
      .mockResolvedValueOnce(figures)
      .mockRejectedValueOnce(new Error('invalid expression')),
  }
  vi.mocked(loadPyodide).mockResolvedValue(runtime as unknown as Awaited<ReturnType<typeof loadPyodide>>)
  const { send, messages } = await worker()
  await send({ type: 'init', id: 'init' })
  await send({ type: 'execute', id: 'a', code: 'answer' })
  expect(runtime.loadPackage.mock.calls).toEqual([[['numpy']], ['pyyaml']])
  expect(imports.destroy).toHaveBeenCalledOnce()
  expect(figures.destroy).toHaveBeenCalledOnce()
  expect(messages().filter(m => m.id === 'a')).toEqual([
    { type: 'status', id: 'a', data: { state: 'busy' } },
    { type: 'stderr', id: 'a', data: 'Installing pyyaml...' },
    { type: 'result', id: 'a', data: { 'text/plain': '42' } },
    { type: 'display_data', id: 'a', data: { 'image/png': 'base64' } },
    { type: 'status', id: 'a', data: { state: 'idle' } },
  ])
  await send({ type: 'execute', id: 'b', code: 'invalid' })
  expect(messages().slice(-2)).toMatchObject([
    { type: 'error', id: 'b', data: { evalue: 'invalid expression' } },
    { type: 'status', id: 'b', data: { state: 'idle' } },
  ])
})
