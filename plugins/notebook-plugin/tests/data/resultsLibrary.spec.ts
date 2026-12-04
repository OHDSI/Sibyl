import 'fake-indexeddb/auto'
// happy-dom's Blob does not survive fake-indexeddb's structured clone; Node's does.
import { Blob as NodeBlob } from 'node:buffer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DB_NAME,
  DB_VERSION,
  INDEX_KEY,
  STORE,
  listStoredResults,
  readIndexSignature,
} from '../../src/data/resultsLibrary'
import { clearResultsStore, seedResultsStore } from '../helpers/seedResultsStore'

function rec(id: string, name: string, addedAt: number, body: string) {
  const blob = new NodeBlob([body]) as unknown as Blob
  return { id, name, size: blob.size, addedAt, blob }
}

// Opens the database as an independent connection and returns every record, so
// the specs can prove the reader left the store untouched. The connection is
// closed before returning, otherwise clearResultsStore() would hang.
function rawGetAll(): Promise<any[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, DB_VERSION)
    open.onsuccess = () => {
      const db = open.result
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll()
      req.onsuccess = () => {
        db.close()
        resolve(req.result)
      }
      req.onerror = () => {
        db.close()
        reject(req.error)
      }
    }
    open.onerror = () => reject(open.error)
  })
}

describe('resultsLibrary constants', () => {
  it('match the store owned by Studies / results-viewer', () => {
    expect(DB_NAME).toBe('results-viewer')
    expect(DB_VERSION).toBe(1)
    expect(STORE).toBe('results')
    expect(INDEX_KEY).toBe('results-viewer:index')
  })
})

describe('listStoredResults', () => {
  afterEach(async () => {
    vi.restoreAllMocks()
    await clearResultsStore()
  })

  it('returns every record with id, name, size, addedAt and blob', async () => {
    await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc'), rec('r_b', 'b.db', 10, 'wxyz')])

    const rows = await listStoredResults()

    expect(rows.map((r) => r.id).sort()).toEqual(['r_a', 'r_b'])
    const a = rows.find((r) => r.id === 'r_a')!
    expect(a.name).toBe('a.zip')
    expect(a.size).toBe(3)
    expect(a.addedAt).toBe(20)
    expect(a.blob.size).toBe(3)
    const b = rows.find((r) => r.id === 'r_b')!
    expect(b.blob.size).toBe(4)
  })

  it('returns [] when the database does not exist yet', async () => {
    await clearResultsStore()
    expect(await listStoredResults()).toEqual([])
  })

  it('returns [] when the database exists but the results store is missing', async () => {
    await clearResultsStore()
    // A version-1 database created by something else without the store: the
    // reader cannot upgrade it (same version), so it must degrade to empty.
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => req.result.createObjectStore('other')
      req.onsuccess = () => {
        req.result.close()
        resolve()
      }
      req.onerror = () => reject(req.error)
    })
    expect(await listStoredResults()).toEqual([])
  })

  it('returns [] for an empty store', async () => {
    await seedResultsStore([])
    expect(await listStoredResults()).toEqual([])
  })

  it('never writes records and leaves the store as it found it', async () => {
    await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
    const before = await rawGetAll()

    await listStoredResults()
    await listStoredResults()

    const after = await rawGetAll()
    expect(after.map((r) => [r.id, r.name, r.size, r.addedAt])).toEqual(
      before.map((r) => [r.id, r.name, r.size, r.addedAt]),
    )
    expect(after).toHaveLength(1)
  })

  it('uses only read-only transactions', async () => {
    await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
    const modes: string[] = []
    const original = IDBDatabase.prototype.transaction
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
      this: IDBDatabase,
      ...args: any[]
    ) {
      modes.push(args[1] ?? 'readonly')
      return (original as any).apply(this, args)
    } as any)

    await listStoredResults()

    expect(modes.length).toBeGreaterThan(0)
    expect(modes.every((m) => m === 'readonly')).toBe(true)
  })

  it('does not touch localStorage[results-viewer:index]', async () => {
    await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
    const raw = localStorage.getItem(INDEX_KEY)
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem')

    await listStoredResults()

    expect(setItem).not.toHaveBeenCalled()
    expect(removeItem).not.toHaveBeenCalled()
    expect(localStorage.getItem(INDEX_KEY)).toBe(raw)
  })

  it('does not create the localStorage index when it is absent', async () => {
    await clearResultsStore()
    await listStoredResults()
    expect(localStorage.getItem(INDEX_KEY)).toBeNull()
  })
})

describe('readIndexSignature', () => {
  afterEach(clearResultsStore)

  it('returns the raw localStorage string unchanged', async () => {
    await seedResultsStore([rec('r_a', 'a.zip', 20, 'abc')])
    expect(readIndexSignature()).toBe(localStorage.getItem(INDEX_KEY))
  })

  it('returns an empty string when there is no index', async () => {
    await clearResultsStore()
    expect(readIndexSignature()).toBe('')
  })

  it('returns an empty string when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    try {
      expect(readIndexSignature()).toBe('')
    } finally {
      vi.restoreAllMocks()
    }
  })
})
