import { beforeEach, expect, it, vi } from 'vitest'
import { WebRKernel } from '@/kernels/webr/WebRKernel'
import { PyodideKernel } from '@/kernels/pyodide/PyodideKernel'
import { kernelRegistry } from '@/kernels/registry'

const runtime = vi.hoisted(() => ({ captureR: vi.fn(), purge: vi.fn() }))
vi.mock('webr', () => ({
  WebR: class {
    init = vi.fn()
    evalRVoid = vi.fn()
    interrupt = vi.fn()
    close = vi.fn()
    Shelter = class {
      captureR = runtime.captureR
      purge = runtime.purge
    }
  },
}))

beforeEach(() => { vi.clearAllMocks() })

it('uses one instance per registered kernel and recreates it after clearing', () => {
  kernelRegistry.register('webr', () => new WebRKernel())
  kernelRegistry.register('pyodide', () => new PyodideKernel())
  expect(kernelRegistry.list()).toEqual(['webr', 'pyodide'])
  expect(kernelRegistry.getByLanguage('r')).toEqual(['webr'])
  expect(kernelRegistry.get('unknown')).toBeUndefined()
  const first = kernelRegistry.get('webr')
  expect(kernelRegistry.get('webr')).toBe(first)
  kernelRegistry.clearInstances()
  expect(kernelRegistry.get('webr')).not.toBe(first)
})

it('streams R messages, warnings and images before the printed value', async () => {
  const kernel = new WebRKernel()
  await kernel.connect({ type: 'webr' })
  const condition = (text: string) => ({ get: async () => ({ toJs: async () => ({ values: [text] }) }) })
  runtime.captureR.mockResolvedValue({
    output: [
      { type: 'message', data: condition('running') },
      { type: 'warning', data: condition('missing values') },
      { type: 'stdout', data: { toJs: async () => [1, 2] } },
      { type: 'stderr', data: null },
    ],
    images: ['chart'], result: { toArray: async () => [3, 4] },
  })
  const outputs = await Array.fromAsync(kernel.execute('summary(x)', 'r'))
  expect(outputs).toEqual([
    { type: 'stream', name: 'stderr', text: 'running' },
    { type: 'stream', name: 'stderr', text: 'Warning message:\nmissing values\n' },
    { type: 'stream', name: 'stdout', text: '[1,2]' },
    { type: 'stream', name: 'stderr', text: '' },
    { type: 'display_data', data: { 'image/png': 'chart' } },
    { type: 'execute_result', executionCount: 1, data: { 'text/plain': '3\n4' } },
  ])
  expect(runtime.purge).toHaveBeenCalledOnce()
  await kernel.disconnect()
})

it('releases the shelter after an R failure and executes a second cell', async () => {
  const kernel = new WebRKernel()
  await kernel.connect({ type: 'webr' })
  runtime.captureR.mockRejectedValueOnce(new Error('unknown column')).mockResolvedValueOnce({
    output: [], images: [], result: { toJs: async () => ({ values: ['retry', 'ok'] }) },
  })
  expect(await Array.fromAsync(kernel.execute('bad', 'r'))).toMatchObject([{ type: 'error', evalue: 'unknown column' }])
  expect(kernel.status).toBe('idle')
  expect(await Array.fromAsync(kernel.execute('good', 'r'))).toMatchObject([
    { executionCount: 2, data: { 'text/plain': 'retry\nok' } },
  ])
  expect(runtime.purge).toHaveBeenCalledTimes(2)
  await kernel.disconnect()
})
