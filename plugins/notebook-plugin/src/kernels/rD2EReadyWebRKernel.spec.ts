import { describe, it, expect, vi, beforeEach } from 'vitest'

// The real WebRKernel dynamically imports `webr`, which cannot start under
// happy-dom. Swap in a fake base class so the wrapper's own ordering logic is
// what gets tested.
const calls: string[] = []
const mountCalls: string[] = []
vi.mock('./resultsMount', () => ({
  createResultsMount: () => ({
    refresh: async () => {
      mountCalls.push('refresh')
      calls.push('results.refresh')
    },
    reset: () => {
      mountCalls.push('reset')
    },
  }),
}))
// The generic kernel's protected `webR` instance; undefined = "not created", which the
// package install step treats as nothing to do.
let webRImpl: unknown
let connectImpl: () => Promise<void> = async () => {}
let executeImpl: (code: string) => AsyncIterable<unknown> = async function* () {}

vi.mock('@trex/notebook', () => {
  class WebRKernel {
    protected webR: unknown = webRImpl
    async connect(): Promise<void> {
      calls.push('super.connect')
      await connectImpl()
    }
    async disconnect(): Promise<void> {
      calls.push('super.disconnect')
    }
    async interrupt(): Promise<void> {
      calls.push('super.interrupt')
    }
    // eslint-disable-next-line require-yield
    async *execute(code: string): AsyncIterable<unknown> {
      calls.push(code.includes('rD2E bootstrap') ? 'super.execute(bootstrap)' : 'super.execute(user)')
      yield* executeImpl(code) as AsyncIterable<unknown>
    }
  }
  return { WebRKernel }
})

const { RD2EReadyWebRKernel } = await import('./rD2EReadyWebRKernel')

const drain = async (it: AsyncIterable<unknown>) => {
  for await (const _ of it) { /* consume */ }
}

describe('RD2EReadyWebRKernel', () => {
  beforeEach(() => {
    calls.length = 0
    mountCalls.length = 0
    webRImpl = undefined
    connectImpl = async () => {}
    executeImpl = async function* () {}
  })

  describe('result-exploration packages (S7)', () => {
    // webR's evalRVoid receives R code; record which package each install call is for.
    const fakeWebR = (failFor: string[] = []) => ({
      evalRVoid: async (code: string) => {
        const pkg = /requireNamespace\("(\w+)"/.exec(code)?.[1] ?? '?'
        calls.push(`install:${pkg}`)
        if (failFor.includes(pkg)) throw new Error(`package '${pkg}' could not be installed`)
      },
    })

    it('installs tibble, DBI and duckdb explicitly, after the kernel is up and before the bootstrap', async () => {
      webRImpl = fakeWebR()
      await new RD2EReadyWebRKernel().connect({ type: 'webr' } as never)
      expect(calls).toEqual([
        'super.connect',
        'install:tibble',
        'install:DBI',
        'install:duckdb',
        'super.execute(bootstrap)',
        'results.refresh',
      ])
    })

    it('only installs what is missing and never attaches anything', async () => {
      const codes: string[] = []
      webRImpl = { evalRVoid: async (code: string) => void codes.push(code) }
      await new RD2EReadyWebRKernel().connect({ type: 'webr' } as never)
      expect(codes).toHaveLength(3)
      for (const code of codes) {
        expect(code).toMatch(/if \(!requireNamespace\("\w+", quietly = TRUE\)\)/)
        expect(code).toContain('webr::install(')
        expect(code).not.toMatch(/\b(library|require)\s*\(/)
      }
    })

    it('logs an install failure, still tries the other packages and still connects', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      webRImpl = fakeWebR(['tibble'])
      await expect(new RD2EReadyWebRKernel().connect({ type: 'webr' } as never)).resolves.toBeUndefined()
      expect(calls).toContain('install:DBI')
      expect(calls).toContain('install:duckdb')
      expect(calls).toContain('super.execute(bootstrap)')
      expect(warn.mock.calls.flat().join(' ')).toContain('tibble')
      warn.mockRestore()
    })

    it('does nothing when the generic kernel has not created webR', async () => {
      webRImpl = undefined
      await new RD2EReadyWebRKernel().connect({ type: 'webr' } as never)
      expect(calls.filter((c) => c.startsWith('install:'))).toEqual([])
    })
  })

  it('runs the bootstrap during connect, after the base kernel is up', async () => {
    const k = new RD2EReadyWebRKernel()
    await k.connect({ type: 'webr' } as never)
    expect(calls).toEqual(['super.connect', 'super.execute(bootstrap)', 'results.refresh'])
  })

  it('does not resolve connect() until the bootstrap has finished', async () => {
    // Deferred built up front: a generator body does not run until the first
    // next(), so assigning the resolver inside it would still be pending here.
    let released!: () => void
    const gate = new Promise<void>((r) => { released = r })
    executeImpl = async function* () {
      await gate
    }
    const k = new RD2EReadyWebRKernel()
    let done = false
    const p = k.connect({ type: 'webr' } as never).then(() => { done = true })
    await new Promise((r) => setTimeout(r, 0))
    expect(done).toBe(false)   // still bootstrapping
    released()
    await p
    expect(done).toBe(true)
  })

  it('makes user code wait for the bootstrap rather than racing it', async () => {
    const k = new RD2EReadyWebRKernel()
    await k.connect({ type: 'webr' } as never)
    await drain(k.execute('print(1)', 'r'))
    // The bootstrap must be fully executed before any user cell runs.
    expect(calls).toEqual([
      'super.connect',
      'super.execute(bootstrap)',
      'results.refresh', // after connect()
      'results.refresh', // before the user cell
      'super.execute(user)',
    ])
  })

  it('rethrows a failed bootstrap so the kernel does not look ready', async () => {
    executeImpl = async function* () {
      throw new Error('webr died')
    }
    const k = new RD2EReadyWebRKernel()
    await expect(k.connect({ type: 'webr' } as never)).rejects.toThrow('webr died')
  })

  it('clears bootstrap state on disconnect', async () => {
    const k = new RD2EReadyWebRKernel()
    await k.connect({ type: 'webr' } as never)
    await k.disconnect()
    expect(calls).toContain('super.disconnect')
    // A fresh connect bootstraps again rather than reusing the dead session.
    calls.length = 0
    await k.connect({ type: 'webr' } as never)
    expect(calls).toEqual(['super.connect', 'super.execute(bootstrap)', 'results.refresh'])
  })

  it('resets the results mount on disconnect so a new WebR is mounted again', async () => {
    const k = new RD2EReadyWebRKernel()
    await k.connect({ type: 'webr' } as never)
    expect(mountCalls).not.toContain('reset')
    await k.disconnect()
    expect(mountCalls).toContain('reset')
  })

  it('does not refresh the results mount for a failed bootstrap', async () => {
    executeImpl = async function* () {
      throw new Error('webr died')
    }
    const k = new RD2EReadyWebRKernel()
    await expect(k.connect({ type: 'webr' } as never)).rejects.toThrow('webr died')
    expect(mountCalls).toEqual([])
  })
})
