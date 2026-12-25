import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WebRKernel } from '@/kernels/webr/WebRKernel'
import { KernelConnectionError, type WebRKernelConfig } from '@/kernels/types'

function session() {
  const captureR = vi.fn()
  const purge = vi.fn()
  return {
    init: vi.fn(),
    close: vi.fn(),
    interrupt: vi.fn(),
    evalRVoid: vi.fn(),
    captureR,
    purge,
    Shelter: class {
      captureR = captureR
      purge = purge
    },
  }
}

// Give replacement workers their own callbacks so a stale response can be
// delivered after a retry without resolving the new execution.
const createSession = vi.fn(session)
vi.mock('webr', () => ({
  WebR: class {
    constructor() { return createSession() }
  },
}))

let worker: ReturnType<typeof session>
let kernel: WebRKernel

beforeEach(() => {
  worker = session()
  createSession.mockReset().mockReturnValueOnce(worker)
  kernel = new WebRKernel()
})

afterEach(async () => {
  vi.restoreAllMocks()
  await kernel.disconnect()
})

const run = (code: string) => Array.fromAsync(kernel.execute(code, 'r'))
const result = (value: unknown) => ({ result: value, output: [], images: [] })

it('reports the cause of startup failures and permits another connection', async () => {
  const failure = new Error('worker failed to start')
  worker.init.mockRejectedValueOnce(failure)
  const statuses = vi.fn()
  kernel.onStatusChange(statuses)
  await expect(kernel.connect({ type: 'webr' })).rejects.toMatchObject({
    name: 'KernelConnectionError', cause: failure, message: failure.message,
  })
  expect(statuses.mock.calls.flat()).toEqual(['connecting', 'error'])
  expect(worker.evalRVoid).not.toHaveBeenCalled()
  await kernel.disconnect()
  await kernel.connect({ type: 'webr' })
  expect(kernel.status).toBe('idle')
})

it('warns on optional setup failures but keeps the base R session usable', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const unavailable = new Error('offline')
  worker.evalRVoid.mockImplementation(async (code: string) => {
    if (code.startsWith('Sys.setenv') || code.includes('missing') || code.includes('checkmate')) {
      throw unavailable
    }
  })
  await kernel.connect({ type: 'webr', envVars: { SITE: 'local' }, preloadPackages: ['missing', 'stats'] })
  expect(warn).toHaveBeenCalledWith('Failed to set R environment variables:', unavailable)
  expect(warn).toHaveBeenCalledWith('Failed to install missing:', unavailable)
  expect(warn).toHaveBeenCalledWith('Failed to load Strategus spec builder:', unavailable)
  expect(worker.evalRVoid).toHaveBeenCalledWith('webr::install("stats")')
  worker.captureR.mockResolvedValueOnce(result(42))
  expect(await run('6 * 7')).toMatchObject([{ type: 'execute_result', data: { 'text/plain': '42' } }])
})

it('checks library and require packages before capture and lets R explain a missing package', async () => {
  await kernel.connect({ type: 'webr' })
  worker.evalRVoid.mockClear().mockRejectedValueOnce(new Error('offline'))
  worker.captureR.mockRejectedValueOnce(new Error('there is no package called missing'))
  const code = 'library("missing")\nrequire(stats)'
  expect(await run(code)).toMatchObject([{ type: 'error', evalue: 'there is no package called missing' }])
  expect(worker.evalRVoid.mock.calls.flat()).toEqual([
    expect.stringContaining('webr::install("missing")'),
    expect.stringContaining('webr::install("stats")'),
  ])
  expect(worker.evalRVoid.mock.invocationCallOrder[1]).toBeLessThan(worker.captureR.mock.invocationCallOrder[0])
  expect(worker.captureR).toHaveBeenCalledWith(code)
  expect(worker.purge).toHaveBeenCalledOnce()
  expect(kernel.status).toBe('idle')
})

it('stops before capture if interrupted during package preparation', async () => {
  await kernel.connect({ type: 'webr' })
  const install = Promise.withResolvers<void>()
  worker.evalRVoid.mockClear().mockReturnValueOnce(install.promise)
  const pending = run('library(first)\nlibrary(second)')
  expect(worker.evalRVoid).toHaveBeenCalledOnce()
  await kernel.interrupt()
  install.resolve()
  await expect(pending).resolves.toEqual([])
  expect(worker.evalRVoid).toHaveBeenCalledOnce()
  expect(worker.captureR).not.toHaveBeenCalled()
  expect(kernel.status).toBe('idle')
})

it('reapplies configuration to a fresh worker when interrupt and teardown fail', async () => {
  const replacement = session()
  createSession.mockReturnValueOnce(replacement)
  const config: WebRKernelConfig = { type: 'webr', envVars: { SITE: 'A"B', PATH: 'C:\\study' }, preloadPackages: ['stats'] }
  await kernel.connect(config)
  worker.interrupt.mockRejectedValueOnce(new Error('worker unresponsive'))
  worker.close.mockRejectedValueOnce(new Error('already closed'))
  await kernel.interrupt()
  expect(worker.close).toHaveBeenCalledOnce()
  expect(replacement.init).toHaveBeenCalledOnce()
  expect(replacement.evalRVoid).toHaveBeenCalledWith(
    String.raw`Sys.setenv("SITE" = "A\"B")
Sys.setenv("PATH" = "C:\\study")`,
  )
  expect(replacement.evalRVoid).toHaveBeenCalledWith('webr::install("stats")')
  replacement.captureR.mockResolvedValueOnce(result({ toJs: async () => 'ok' }))
  expect(await run('status')).toMatchObject([{ data: { 'text/plain': 'ok' } }])
  expect(worker.captureR).not.toHaveBeenCalled()
})

it('propagates a failed restart rather than advertising a ready kernel', async () => {
  await kernel.connect({ type: 'webr' })
  const replacement = session()
  replacement.init.mockRejectedValueOnce('worker unavailable')
  createSession.mockReturnValueOnce(replacement)
  worker.interrupt.mockRejectedValueOnce(new Error('interrupt unsupported'))
  await expect(kernel.interrupt()).rejects.toBeInstanceOf(KernelConnectionError)
  expect(kernel.status).toBe('error')
})

it('does not lose valid output when a condition or result proxy has expired', async () => {
  await kernel.connect({ type: 'webr' })
  const expired = async () => { throw new Error('expired proxy') }
  worker.captureR.mockResolvedValueOnce({
    output: [
      { type: 'warning', data: { get: expired, toJs: async () => 'fallback' } },
      { type: 'stdout', data: { toJs: expired } },
      { type: 'stdout', data: { rows: 7 } },
      { type: 'stdout', data: 'done' },
    ],
    images: [], result: { toArray: expired },
  })
  worker.purge.mockImplementationOnce(() => { throw new Error('already purged') })
  const outputs = await run('summary(x)')
  expect(outputs).toContainEqual({ type: 'stream', name: 'stdout', text: 'done' })
  expect(outputs).toContainEqual({ type: 'stream', name: 'stdout', text: '{"rows":7}' })
  expect(outputs.some(output => output.type === 'error')).toBe(false)
  expect(worker.purge).toHaveBeenCalledOnce()
  expect(kernel.status).toBe('idle')
})

it('ignores a cancelled result even if another cell has already started', async () => {
  await kernel.connect({ type: 'webr' })
  const previous = Promise.withResolvers<unknown>()
  const current = Promise.withResolvers<unknown>()
  worker.captureR.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
  const stale = run('old()')
  await vi.waitFor(() => expect(worker.captureR).toHaveBeenCalledTimes(1))
  await kernel.interrupt()
  const retry = run('new()')
  await vi.waitFor(() => expect(worker.captureR).toHaveBeenCalledTimes(2))
  previous.resolve(result(1))
  const staleOutput = await stale
  const status = kernel.status
  current.resolve(result(2))
  expect(await retry).toMatchObject([{ executionCount: 2, data: { 'text/plain': '2' } }])
  expect(staleOutput).toEqual([])
  expect(status).toBe('busy')
  expect(worker.purge).toHaveBeenCalledTimes(2)
  expect(kernel.status).toBe('idle')
})

it('suppresses late capture errors after disconnect without reviving the kernel', async () => {
  await kernel.connect({ type: 'webr' })
  const capture = Promise.withResolvers<unknown>()
  worker.captureR.mockReturnValueOnce(capture.promise)
  const pending = run('slow()')
  await vi.waitFor(() => expect(worker.captureR).toHaveBeenCalledOnce())
  await kernel.disconnect()
  capture.reject(new Error('worker terminated'))
  await expect(pending).resolves.toEqual([])
  expect(worker.purge).toHaveBeenCalledOnce()
  expect(kernel.status).toBe('disconnected')
})

it.each(['stream', 'image'])('stops before the next buffered %s after cancellation', async next => {
  await kernel.connect({ type: 'webr' })
  worker.captureR.mockResolvedValueOnce({
    output: [{ type: 'stdout', data: 'first' }, ...(next === 'stream' ? [{ type: 'stdout', data: 'later' }] : [])],
    images: ['chart'], result: 42,
  })
  const execution = kernel.execute('plot(x)', 'r')[Symbol.asyncIterator]()
  expect(await execution.next()).toMatchObject({ done: false, value: { text: 'first' } })
  await kernel.interrupt()
  expect(await execution.next()).toMatchObject({ done: true })
  expect(worker.purge).toHaveBeenCalledOnce()
})

it('drops a pending conversion when interrupted', async () => {
  await kernel.connect({ type: 'webr' })
  const conversion = Promise.withResolvers<number[]>()
  const toArray = vi.fn(() => conversion.promise)
  worker.captureR.mockResolvedValueOnce(result({ toArray }))
  const pending = run('values')
  await vi.waitFor(() => expect(toArray).toHaveBeenCalledOnce())
  await kernel.interrupt()
  conversion.resolve([41, 42])
  await expect(pending).resolves.toEqual([])
  expect(worker.purge).toHaveBeenCalledOnce()
})

it.each(['success', 'failure'])('ignores a delayed interrupt %s during a retry', async outcome => {
  await kernel.connect({ type: 'webr' })
  const interrupt = Promise.withResolvers<void>()
  worker.interrupt.mockReturnValueOnce(interrupt.promise)
  const stopping = kernel.interrupt()
  const capture = Promise.withResolvers<unknown>()
  worker.captureR.mockReturnValueOnce(capture.promise)
  const retry = run('again()')
  await vi.waitFor(() => expect(worker.captureR).toHaveBeenCalledOnce())
  if (outcome === 'failure') interrupt.reject(new Error('late'))
  else interrupt.resolve()
  await stopping
  expect(worker.close).not.toHaveBeenCalled()
  expect(kernel.status).toBe('busy')
  capture.resolve(result(7))
  expect(await retry).toMatchObject([{ data: { 'text/plain': '7' } }])
  expect(kernel.status).toBe('idle')
})

it('cleans up the shelter when an interrupt arrives during its construction', async () => {
  await kernel.connect({ type: 'webr' })
  const pending = run('delayed()')
  await kernel.interrupt()
  await expect(pending).resolves.toEqual([])
  expect(worker.captureR).not.toHaveBeenCalled()
  expect(worker.purge).toHaveBeenCalledOnce()
})
