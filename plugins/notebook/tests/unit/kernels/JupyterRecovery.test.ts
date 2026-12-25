import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { JupyterKernel } from '@/kernels/jupyter/JupyterKernel'
import { KernelConnectionError } from '@/kernels/types'

const config = { type: 'jupyter', serverUrl: 'https://example.org', kernelId: 'demo', token: 'test' } as const

// WebSocket.close() starts a handshake. A close event can arrive after a retry.
let socket: Socket
class Socket {
  onopen?: () => void
  onclose?: () => void
  onerror?: (event: Event) => void
  onmessage?: (event: MessageEvent) => void
  send = vi.fn<(data: string) => void>()
  close = vi.fn()

  constructor() {
    socket = this
  }

  reply(index: number, status: string) {
    const parent_header = JSON.parse(this.send.mock.calls[index][0]).header
    this.onmessage?.(new MessageEvent('message', {
      data: JSON.stringify({ header: { msg_type: 'execute_reply' }, parent_header, content: { status } }),
    }))
  }
}

beforeEach(() => {
  vi.stubGlobal('WebSocket', Socket)
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function open(kernel: JupyterKernel) {
  const connected = kernel.connect(config)
  socket.onopen?.()
  await connected
  expect(kernel.status).toBe('idle')
}

it.each(['server', 'client'] as const)('releases waiting cells after a %s disconnect', async origin => {
  const kernel = new JupyterKernel()
  await open(kernel)
  const results = Promise.allSettled(['first', 'second'].map(code => Array.fromAsync(kernel.execute(code))))
  expect(socket.send).toHaveBeenCalledTimes(2)
  if (origin === 'server') socket.onclose?.()
  else await kernel.disconnect()
  expect(await results).toEqual([
    { status: 'rejected', reason: expect.any(KernelConnectionError) },
    { status: 'rejected', reason: expect.any(KernelConnectionError) },
  ])
  expect(kernel.status).toBe('disconnected')
}, 1500)

it('ignores delayed close events from a previous connection', async () => {
  const kernel = new JupyterKernel()
  await open(kernel)
  const previous = socket
  await kernel.disconnect()
  await open(kernel)
  previous.onclose?.()
  expect(kernel.status).toBe('idle')
  const result = Array.fromAsync(kernel.execute('1'))
  socket.reply(0, 'ok')
  expect(await result).toEqual([])
})

it('keeps the kernel busy until the last outstanding request completes', async () => {
  const kernel = new JupyterKernel()
  await open(kernel)
  const first = Array.fromAsync(kernel.execute('first'))
  const second = Array.fromAsync(kernel.execute('second'))
  socket.reply(1, 'aborted')
  await expect(second).rejects.toThrow('Execution aborted')
  expect(kernel.status).toBe('busy')
  socket.reply(0, 'ok')
  await expect(first).resolves.toEqual([])
  expect(kernel.status).toBe('idle')
})

it.each(['timeout', 'error', 'close'])('retries after a handshake %s and releases the failed socket', async cause => {
  const kernel = new JupyterKernel()
  const failed = expect(kernel.connect(config)).rejects.toBeInstanceOf(KernelConnectionError)
  if (cause === 'timeout') await vi.advanceTimersByTimeAsync(10_000)
  if (cause === 'error') socket.onerror?.(new Event('error'))
  if (cause === 'close') socket.onclose?.()
  await failed
  expect(kernel.status).toBe('error')
  if (cause !== 'close') expect(socket.close).toHaveBeenCalledOnce()
  await open(kernel)
  expect(vi.getTimerCount()).toBe(0)
}, 1500)

it('keeps a completed reply if the server closes before the consumer resumes', async () => {
  const kernel = new JupyterKernel()
  await open(kernel)
  const finished = Array.fromAsync(kernel.execute('finished'))
  socket.reply(0, 'ok')
  socket.onclose?.()
  await expect(finished).resolves.toEqual([])
  expect(kernel.status).toBe('disconnected')
})

it('can replace a connecting socket without leaving a timeout behind', async () => {
  const kernel = new JupyterKernel()
  const cancelled = expect(kernel.connect(config)).rejects.toThrow('cancelled')
  await expect(Array.fromAsync(kernel.execute('1'))).rejects.toThrow('not connected')
  const previous = socket
  await open(kernel)
  await cancelled
  expect(previous.close).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('does not revive a disconnected session when an interrupt request returns late', async () => {
  const kernel = new JupyterKernel()
  await open(kernel)
  const response = Promise.withResolvers<Response>()
  vi.stubGlobal('fetch', vi.fn(() => response.promise))
  const interrupt = kernel.interrupt()
  await kernel.disconnect()
  response.resolve(new Response())
  await interrupt
  expect(kernel.status).toBe('disconnected')
})

it('preserves the underlying socket creation error and permits a fresh connection', async () => {
  const kernel = new JupyterKernel()
  const failure = new Error('invalid server URL')
  vi.stubGlobal('WebSocket', class {
    constructor() { throw failure }
  })
  await expect(kernel.connect(config)).rejects.toMatchObject({ name: 'KernelConnectionError', cause: failure })
  expect(kernel.status).toBe('error')
  vi.stubGlobal('WebSocket', Socket)
  await open(kernel)
})

it('keeps the error status if an in-flight reply arrives after a socket error', async () => {
  const kernel = new JupyterKernel()
  await open(kernel)
  const result = Array.fromAsync(kernel.execute('first'))
  socket.onerror?.(new Event('error'))
  socket.reply(0, 'ok')
  await expect(result).resolves.toEqual([])
  expect(kernel.status).toBe('error')
  socket.onclose?.()
  expect(kernel.status).toBe('disconnected')
})
