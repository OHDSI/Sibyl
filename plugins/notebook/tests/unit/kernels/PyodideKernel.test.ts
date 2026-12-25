import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PyodideKernel } from '@/kernels/pyodide/PyodideKernel'
import type { WorkerRequest } from '@/kernels/pyodide/pyodide-worker'

let worker: FakeWorker
class FakeWorker extends EventTarget {
  terminate = vi.fn()
  onmessage?: (event: MessageEvent) => void
  constructor() {
    super()
    worker = this
  }
  postMessage = vi.fn((request: WorkerRequest) => {
    if (request.type === 'init') {
      this.send('ready', '')
      this.send('status', '', { state: 'idle' })
    }
  })
  send(type: string, id: string, data?: unknown) {
    const event = new MessageEvent('message', { data: { type, id, data } })
    this.dispatchEvent(event)
    this.onmessage?.(event)
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('Worker', FakeWorker)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('streams ordered outputs with separate errors and ignores messages after completion', async () => {
  const kernel = new PyodideKernel()
  const status = vi.fn()
  const unsubscribe = kernel.onStatusChange(status)
  await kernel.connect({ type: 'pyodide' })
  const result = Array.fromAsync(kernel.execute('print(1)', 'python'))
  const { id } = worker.postMessage.mock.calls[1][0]
  worker.send('stdout', id, '1')
  worker.send('stderr', id, 'warning')
  worker.send('display_data', id, { 'text/plain': 'table' })
  worker.send('result', id, { 'text/plain': '2' })
  worker.send('status', id, { state: 'idle' })
  worker.send('stdout', id, 'late')
  await vi.advanceTimersByTimeAsync(50)
  expect(await result).toEqual([
    { type: 'stream', name: 'stdout', text: '1' },
    { type: 'stream', name: 'stderr', text: 'warning' },
    { type: 'display_data', data: { 'text/plain': 'table' } },
    { type: 'execute_result', data: { 'text/plain': '2' }, executionCount: 0 },
  ])
  unsubscribe()
  await kernel.disconnect()
  expect(status.mock.calls.flat()).toEqual(['connecting', 'idle', 'idle'])
})

it('reports Python exceptions as terminal cell output', async () => {
  const kernel = new PyodideKernel()
  await kernel.connect({ type: 'pyodide' })
  const result = Array.fromAsync(kernel.execute('bad', 'python'))
  const error = { ename: 'NameError', evalue: 'bad', traceback: ['line 1'] }
  worker.send('error', worker.postMessage.mock.calls[1][0].id, error)
  await vi.advanceTimersByTimeAsync(50)
  expect(await result).toEqual([{ type: 'error', ...error }])
})

it.each(['disconnect', 'interrupt'] as const)('%s releases active executions', async action => {
  const kernel = new PyodideKernel()
  await kernel.connect({ type: 'pyodide', preloadPackages: ['numpy'] })
  const original = worker
  const result = Array.fromAsync(kernel.execute('while True: pass', 'python'))
  const check = expect(result).rejects.toThrow('Execution interrupted')
  await kernel[action]()
  await vi.advanceTimersByTimeAsync(50)
  await check
  expect(original.terminate).toHaveBeenCalledOnce()
  expect(kernel.status).toBe(action === 'disconnect' ? 'disconnected' : 'idle')
  if (action === 'interrupt') {
    expect(worker.postMessage).toHaveBeenCalledWith(expect.objectContaining({ preloadPackages: ['numpy'] }))
  }
}, 2000)

it('rejects unsupported languages and disconnected execution', async () => {
  const kernel = new PyodideKernel()
  await expect(Array.fromAsync(kernel.execute('', 'r'))).rejects.toThrow('only supports Python')
  await expect(Array.fromAsync(kernel.execute('', 'python'))).rejects.toThrow('not connected')
  await expect(kernel.connect({ type: 'webr' })).rejects.toThrow('Invalid config')
})
