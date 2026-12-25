/**
 * Unit tests for useKernel composable
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { withSetup } from '../../helpers/withSetup'
import { useKernel } from '@/hooks/useKernel'
import type { KernelPlugin, KernelConfig, KernelStatus, KernelOutput } from '@/kernels/types'

// Mock kernel implementation
function createMockKernel(id: string = 'pyodide'): KernelPlugin {
  let status: KernelStatus = 'disconnected'
  const statusCallbacks = new Set<(status: KernelStatus) => void>()

  return {
    id,
    name: 'Mock Kernel',
    languages: ['python'] as const,
    get status() {
      return status
    },
    async connect(/* config: KernelConfig */) {
      status = 'connecting'
      statusCallbacks.forEach((cb) => cb(status))
      await new Promise((resolve) => setTimeout(resolve, 10))
      status = 'idle'
      statusCallbacks.forEach((cb) => cb(status))
    },
    async disconnect() {
      status = 'disconnected'
      statusCallbacks.forEach((cb) => cb(status))
    },
    async *execute(/* code: string, language: 'python' | 'r' */): AsyncIterable<KernelOutput> {
      status = 'busy'
      statusCallbacks.forEach((cb) => cb(status))
      yield { type: 'stream', name: 'stdout', text: 'Hello' }
      status = 'idle'
      statusCallbacks.forEach((cb) => cb(status))
    },
    async interrupt() {
      status = 'idle'
      statusCallbacks.forEach((cb) => cb(status))
    },
    onStatusChange(callback: (status: KernelStatus) => void) {
      statusCallbacks.add(callback)
      return () => statusCallbacks.delete(callback)
    },
  }
}

describe('useKernel', () => {
  let mockKernel: KernelPlugin

  beforeEach(() => {
    mockKernel = createMockKernel()
  })

  it('starts with disconnected status', () => {
    const [api] = withSetup(() => useKernel())
    expect(api.status.value).toBe('disconnected')
    expect(api.kernel.value).toBeNull()
  })

  it('connects to a kernel', async () => {
    const [api] = withSetup(() => useKernel({ kernels: [mockKernel] }))

    await api.connect({ type: 'pyodide' } as KernelConfig)

    // shallowRef stores the raw object, so identity is preserved directly.
    expect(api.kernel.value).toBe(mockKernel)
    expect(api.status.value).toBe('idle')
  })

  it('disconnects from kernel', async () => {
    const [api] = withSetup(() => useKernel({ kernels: [mockKernel] }))

    await api.connect({ type: 'pyodide' } as KernelConfig)
    await api.disconnect()

    expect(api.status.value).toBe('disconnected')
  })

  it('throws when connecting to unknown kernel type', async () => {
    const [api] = withSetup(() => useKernel({ kernels: [mockKernel] }))

    await expect(api.connect({ type: 'unknown' } as KernelConfig)).rejects.toThrow(
      'No kernel found for type: unknown'
    )
  })

  it('calls onStatusChange callback', async () => {
    const onStatusChange = vi.fn()
    const [api] = withSetup(() => useKernel({ kernels: [mockKernel], onStatusChange }))

    await api.connect({ type: 'pyodide' } as KernelConfig)

    expect(onStatusChange).toHaveBeenCalled()
  })

  it('can execute code', async () => {
    const [api] = withSetup(() => useKernel({ kernels: [mockKernel] }))

    await api.connect({ type: 'pyodide' } as KernelConfig)

    const outputs: KernelOutput[] = []
    for await (const output of api.execute('print("hello")', 'python')) {
      outputs.push(output)
    }

    expect(outputs.length).toBeGreaterThan(0)
    expect(outputs[0].type).toBe('stream')
  })

  it('throws when executing without connection', () => {
    const [api] = withSetup(() => useKernel())

    expect(() => {
      api.execute('code', 'python')
    }).toThrow('No kernel connected')
  })
})

it('routes configured kernels by language and retains environment settings when switching', async () => {
  const python = createMockKernel()
  const r = Object.assign(createMockKernel('webr'), { languages: ['r'] as const })
  const config = { type: 'webr', envVars: { SITE: 'demo' } } as const
  const connect = vi.spyOn(r, 'connect')
  const [api, unmount] = withSetup(() => useKernel({
    kernels: [python, r], kernelConfigs: [{ type: 'pyodide' }, config],
  }))
  try {
    await vi.waitFor(() => expect(api.kernelStatuses.value.get('webr')).toBe('idle'))
    expect(api.getKernelForLanguage('r')).toBe(r)
    expect(api.getKernelForLanguage('python')).toBe(python)
    await api.switchKernel('webr')
    expect(connect).toHaveBeenLastCalledWith(config)
    expect(api.activeKernelId.value).toBe('webr')
    await expect(api.switchKernel('unknown')).rejects.toThrow('No kernel found')
    expect(api.activeKernelId.value).toBe('webr')
  } finally {
    unmount()
  }
})

it('keeps a healthy kernel available during a partial startup failure and retry', async () => {
  const python = createMockKernel()
  const r = Object.assign(createMockKernel('webr'), { languages: ['r'] as const })
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const failure = new Error('R startup failed')
  vi.spyOn(r, 'connect').mockRejectedValueOnce(failure)
  const [api, unmount] = withSetup(() => useKernel({
    kernels: [python, r], kernelConfigs: [{ type: 'webr' }, { type: 'pyodide' }],
  }))
  try {
    expect(api.aggregateStatus.value).toBe('connecting')
    await vi.waitFor(() => expect(api.aggregateStatus.value).toBe('idle'))
    expect(warning).toHaveBeenCalledWith('Failed to connect kernel webr:', failure)
    expect(api.kernelStatuses.value.get('webr')).toBe('error')
    expect(api.getKernelForLanguage('r')).toBeNull()
    expect(api.getKernelForLanguage('python')).toBe(python)

    await api.switchKernel('webr')
    expect(api.getKernelForLanguage('r')).toBe(r)
    const execution = api.execute('1', 'r')[Symbol.asyncIterator]()
    await execution.next()
    expect(api.aggregateStatus.value).toBe('busy')
    await api.interrupt()
    expect(api.aggregateStatus.value).toBe('idle')
    await execution.return?.()
  } finally {
    warning.mockRestore()
    unmount()
  }
})

it('blocks duplicate connections during startup and detaches the old kernel after switching', async () => {
  const python = createMockKernel()
  const r = Object.assign(createMockKernel('webr'), { languages: ['r'] as const })
  const connect = vi.spyOn(python, 'connect')
  const [api, unmount] = withSetup(() => useKernel({
    kernels: [python, r], defaultConfig: { type: 'pyodide' },
  }))
  try {
    expect(api.isConnecting.value).toBe(true)
    await api.connect({ type: 'pyodide' })
    expect(connect).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(api.isConnecting.value).toBe(false))
    expect(api.activeKernelId.value).toBe('pyodide')
    expect(api.availableKernels.value.map(k => k.id)).toEqual(['pyodide', 'webr'])
    await api.switchKernel('webr')
    expect(python.status).toBe('disconnected')
    await python.disconnect()
    expect(api.aggregateStatus.value).toBe('idle')
    expect(api.activeKernelId.value).toBe('webr')
  } finally {
    unmount()
  }
})
