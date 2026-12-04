import 'fake-indexeddb/auto'
// happy-dom's Blob does not survive fake-indexeddb's structured clone; Node's does.
import { Blob as NodeBlob } from 'node:buffer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  RESULTS_DIR,
  RESULTS_INDEX_PATH,
  createResultsMount,
} from '../../src/kernels/resultsMount'
import { INDEX_KEY } from '../../src/data/resultsLibrary'
import { clearResultsStore, seedResultsStore } from '../helpers/seedResultsStore'

function rec(id: string, name: string, addedAt: number, body: string) {
  const blob = new NodeBlob([body]) as unknown as Blob
  return { id, name, size: blob.size, addedAt, blob }
}

// Mocked WebR FS. `files` is a tiny in-memory model so fallback bytes can be
// asserted; `mounts` tracks what is currently mounted.
function makeWebR(opts: { mountThrows?: boolean; writeThrowsFor?: RegExp } = {}) {
  const files = new Map<string, Uint8Array | string>()
  const mounts = new Set<string>()
  const FS = {
    mkdir: vi.fn(async (path: string) => {
      if (path === '/d2e' && files.has('/d2e/__dir__')) throw new Error('EEXIST')
    }),
    mount: vi.fn(async (_type: string, _opts: unknown, mountpoint: string) => {
      if (opts.mountThrows) throw new Error('WORKERFS unavailable')
      mounts.add(mountpoint)
    }),
    unmount: vi.fn(async (mountpoint: string) => {
      mounts.delete(mountpoint)
    }),
    writeFile: vi.fn(async (path: string, data: Uint8Array | string) => {
      if (opts.writeThrowsFor?.test(path)) throw new Error('write failed')
      files.set(path, data)
    }),
    unlink: vi.fn(async (path: string) => {
      files.delete(path)
    }),
  }
  return { FS, files, mounts }
}

function indexWrites(webR: ReturnType<typeof makeWebR>): any[] {
  return webR.FS.writeFile.mock.calls
    .filter((c) => c[0] === RESULTS_INDEX_PATH)
    .map((c) => JSON.parse(new TextDecoder().decode(c[1] as Uint8Array)))
}

describe('resultsMount', () => {
  beforeEach(async () => {
    await clearResultsStore()
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await clearResultsStore()
  })

  it('uses the documented paths', () => {
    expect(RESULTS_DIR).toBe('/d2e/results')
    expect(RESULTS_INDEX_PATH).toBe('/d2e/results-index.json')
  })

  it('first refresh mounts one blob per id at /d2e/results and writes the index', async () => {
    await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc'), rec('r_b', 'b.db', 10, 'wxyz')])
    const webR = makeWebR()
    const mount = createResultsMount(() => webR)

    await mount.refresh()

    expect(webR.FS.mount).toHaveBeenCalledTimes(1)
    const [type, options, mountpoint] = webR.FS.mount.mock.calls[0] as any[]
    expect(type).toBe('WORKERFS')
    expect(mountpoint).toBe('/d2e/results')
    // webR 0.5.8 only accepts the `packages` form: ONE package, one file entry per id.
    expect(options.blobs).toBeUndefined()
    expect(options.packages).toHaveLength(1)
    const files = options.packages[0].metadata.files as any[]
    expect(files.map((f) => f.filename).sort()).toEqual(['/r_a', '/r_b'])
    const fa = files.find((f) => f.filename === '/r_a')
    const fb = files.find((f) => f.filename === '/r_b')
    expect(fa.end - fa.start).toBe(3)
    expect(fb.end - fb.start).toBe(4)
    // Byte ranges are contiguous and cover the whole package blob.
    expect(Math.min(fa.start, fb.start)).toBe(0)
    expect(Math.max(fa.end, fb.end)).toBe(7)

    const written = indexWrites(webR)
    expect(written).toHaveLength(1)
    expect([...written[0]].sort((x: any, y: any) => x.id.localeCompare(y.id))).toEqual([
      { id: 'r_a', name: 'a.zip', size: 3, addedAt: 20 },
      { id: 'r_b', name: 'b.db', size: 4, addedAt: 10 },
    ])
  })

  it('creates the parent directories before mounting', async () => {
    await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
    const webR = makeWebR()
    await createResultsMount(() => webR).refresh()
    const paths = webR.FS.mkdir.mock.calls.map((c) => c[0])
    expect(paths).toContain('/d2e')
    expect(paths).toContain('/d2e/results')
    expect(webR.FS.mkdir.mock.invocationCallOrder[0]).toBeLessThan(
      webR.FS.mount.mock.invocationCallOrder[0],
    )
  })

  it('a second refresh with an unchanged index string does nothing', async () => {
    await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
    const webR = makeWebR()
    const mount = createResultsMount(() => webR)

    await mount.refresh()
    const counts = {
      mkdir: webR.FS.mkdir.mock.calls.length,
      mount: webR.FS.mount.mock.calls.length,
      write: webR.FS.writeFile.mock.calls.length,
    }
    await mount.refresh()
    await mount.refresh()

    expect(webR.FS.mount.mock.calls.length).toBe(counts.mount)
    expect(webR.FS.unmount).not.toHaveBeenCalled()
    expect(webR.FS.writeFile.mock.calls.length).toBe(counts.write)
    expect(webR.FS.mkdir.mock.calls.length).toBe(counts.mkdir)
  })

  it('a changed index string unmounts and remounts with the new set', async () => {
    await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
    const webR = makeWebR()
    const mount = createResultsMount(() => webR)
    await mount.refresh()

    // A second result is downloaded in Studies -> Results.
    await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc'), rec('r_c', 'c.zip', 30, 'zz')])
    await mount.refresh()

    expect(webR.FS.unmount).toHaveBeenCalledTimes(1)
    expect(webR.FS.unmount).toHaveBeenCalledWith('/d2e/results')
    expect(webR.FS.mount).toHaveBeenCalledTimes(2)
    const second = (webR.FS.mount.mock.calls[1] as any[])[1]
    expect((second.packages[0].metadata.files as any[]).map((f) => f.filename).sort()).toEqual([
      '/r_a',
      '/r_c',
    ])
    expect(webR.FS.unmount.mock.invocationCallOrder[0]).toBeLessThan(
      webR.FS.mount.mock.invocationCallOrder[1],
    )
    const written = indexWrites(webR)
    expect(written).toHaveLength(2)
    expect(written[1].map((r: any) => r.id).sort()).toEqual(['r_a', 'r_c'])
  })

  it('an empty library still writes [] as the index', async () => {
    await seedResultsStore([])
    const webR = makeWebR()
    await createResultsMount(() => webR).refresh()
    expect(indexWrites(webR)).toEqual([[]])
  })

  it('removing the last result unmounts and rewrites the index as []', async () => {
    await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
    const webR = makeWebR()
    const mount = createResultsMount(() => webR)
    await mount.refresh()

    await clearResultsStore()
    await seedResultsStore([])
    await mount.refresh()

    expect(webR.FS.unmount).toHaveBeenCalledWith('/d2e/results')
    expect(indexWrites(webR).at(-1)).toEqual([])
  })

  it('is a no-op when there is no WebR instance yet', async () => {
    await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
    const mount = createResultsMount(() => null)
    await expect(mount.refresh()).resolves.toBeUndefined()
  })

  it('does not touch the stored data or the localStorage index', async () => {
    await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
    const raw = localStorage.getItem(INDEX_KEY)
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem')
    await createResultsMount(() => makeWebR()).refresh()
    expect(setItem).not.toHaveBeenCalled()
    expect(removeItem).not.toHaveBeenCalled()
    expect(localStorage.getItem(INDEX_KEY)).toBe(raw)
  })

  it('reset() makes the next refresh mount again even if the index is unchanged', async () => {
    await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
    const first = makeWebR()
    const second = makeWebR()
    let current = first
    const mount = createResultsMount(() => current)

    await mount.refresh()
    mount.reset() // kernel disconnected; a new WebR instance replaces the old one
    current = second
    await mount.refresh()

    expect(second.FS.mount).toHaveBeenCalledTimes(1)
    expect(indexWrites(second)).toHaveLength(1)
    // The old instance is gone: nothing is unmounted from the new one.
    expect(second.FS.unmount).not.toHaveBeenCalled()
  })

  it('treats a different WebR instance as fresh even without reset()', async () => {
    await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
    const first = makeWebR()
    const second = makeWebR()
    let current = first
    const mount = createResultsMount(() => current)

    await mount.refresh()
    current = second // kernel restarted behind our back
    await mount.refresh()

    expect(second.FS.mount).toHaveBeenCalledTimes(1)
    expect(second.FS.unmount).not.toHaveBeenCalled()
  })

  it('serialises overlapping refresh() calls', async () => {
    await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
    const webR = makeWebR()
    const mount = createResultsMount(() => webR)
    await Promise.all([mount.refresh(), mount.refresh(), mount.refresh()])
    expect(webR.FS.mount).toHaveBeenCalledTimes(1)
    expect(indexWrites(webR)).toHaveLength(1)
  })

  describe('failure handling', () => {
    it('a store read failure is caught and logged, never thrown', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const webR = makeWebR()
      const mount = createResultsMount(() => webR, {
        listStoredResults: async () => {
          throw new Error('idb exploded')
        },
        readIndexSignature: () => 'sig',
      })
      await expect(mount.refresh()).resolves.toBeUndefined()
      expect(warn).toHaveBeenCalled()
      expect(webR.FS.mount).not.toHaveBeenCalled()
    })

    it('a store read failure after the old mount was removed leaves an empty index, not stale entries (N1)', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      let fail = false
      let sig = 'one'
      const webR = makeWebR()
      const mount = createResultsMount(() => webR, {
        listStoredResults: async () => {
          if (fail) throw new Error('idb exploded')
          return [rec('r_a', 'a.zip', 20, 'abc')]
        },
        readIndexSignature: () => sig,
      })
      await mount.refresh()
      expect(indexWrites(webR).at(-1)).toEqual([{ id: 'r_a', name: 'a.zip', size: 3, addedAt: 20 }])

      // The library changes, the old mount is removed, and then reading the store fails.
      sig = 'two'
      fail = true
      await expect(mount.refresh()).resolves.toBeUndefined()
      expect(webR.mounts.has('/d2e/results')).toBe(false)
      // R must not be told about files that are gone.
      expect(indexWrites(webR).at(-1)).toEqual([])

      // ... and the next refresh retries and publishes the real list again.
      fail = false
      await mount.refresh()
      expect(indexWrites(webR).at(-1)).toEqual([{ id: 'r_a', name: 'a.zip', size: 3, addedAt: 20 }])
      expect(webR.mounts.has('/d2e/results')).toBe(true)
    })

    it('a failed refresh is retried on the next call', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      let fail = true
      const webR = makeWebR()
      const mount = createResultsMount(() => webR, {
        listStoredResults: async () => {
          if (fail) throw new Error('idb exploded')
          return [rec('r_a', 'a.zip', 20, 'abc')]
        },
        readIndexSignature: () => 'sig',
      })
      await mount.refresh()
      fail = false
      await mount.refresh()
      expect(webR.FS.mount).toHaveBeenCalledTimes(1)
    })

    it('a mount failure falls back to writing each blob into /d2e/results/<id>', async () => {
      await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc'), rec('r_b', 'b.db', 10, 'wxyz')])
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const webR = makeWebR({ mountThrows: true })

      await expect(createResultsMount(() => webR).refresh()).resolves.toBeUndefined()

      expect(webR.FS.mount).toHaveBeenCalled()
      const a = webR.files.get('/d2e/results/r_a') as Uint8Array
      const b = webR.files.get('/d2e/results/r_b') as Uint8Array
      expect(Array.from(a)).toEqual([...'abc'].map((c) => c.charCodeAt(0)))
      expect(Array.from(b)).toEqual([...'wxyz'].map((c) => c.charCodeAt(0)))
      // Index is written exactly as in the WORKERFS path.
      expect(indexWrites(webR)).toHaveLength(1)
      expect(indexWrites(webR)[0]).toHaveLength(2)
      // Warned, and only once for the fallback.
      const fallbackWarnings = warn.mock.calls.filter((c) => /fall(ing)? ?back/i.test(String(c[0])))
      expect(fallbackWarnings).toHaveLength(1)
    })

    it('does not read blob bytes at all while WORKERFS works (lazy)', async () => {
      await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
      const spy = vi.spyOn(NodeBlob.prototype, 'arrayBuffer')
      const webR = makeWebR()
      await createResultsMount(() => webR).refresh()
      expect(spy).not.toHaveBeenCalled()
    })

    it('fallback warns once across several refreshes and rewrites files on change', async () => {
      await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const webR = makeWebR({ mountThrows: true })
      const mount = createResultsMount(() => webR)
      await mount.refresh()

      await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc'), rec('r_c', 'c.zip', 30, 'zz')])
      await mount.refresh()

      expect(webR.files.has('/d2e/results/r_a')).toBe(true)
      expect(webR.files.has('/d2e/results/r_c')).toBe(true)
      const fallbackWarnings = warn.mock.calls.filter((c) => /fall(ing)? ?back/i.test(String(c[0])))
      expect(fallbackWarnings).toHaveLength(1)
    })

    it('fallback removes files of results that disappeared', async () => {
      await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc'), rec('r_c', 'c.zip', 30, 'zz')])
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const webR = makeWebR({ mountThrows: true })
      const mount = createResultsMount(() => webR)
      await mount.refresh()
      expect(webR.files.has('/d2e/results/r_c')).toBe(true)

      await clearResultsStore()
      await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
      await mount.refresh()

      expect(webR.files.has('/d2e/results/r_a')).toBe(true)
      expect(webR.files.has('/d2e/results/r_c')).toBe(false)
    })

    it('when both mount and fallback fail it logs, does not throw, and leaves an empty index', async () => {
      await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const webR = makeWebR({ mountThrows: true, writeThrowsFor: /\/d2e\/results\/r_a$/ })

      await expect(createResultsMount(() => webR).refresh()).resolves.toBeUndefined()

      expect(warn).toHaveBeenCalled()
      // No result is advertised as available when its bytes could not be staged.
      expect(indexWrites(webR).at(-1)).toEqual([])
    })
  })
})
