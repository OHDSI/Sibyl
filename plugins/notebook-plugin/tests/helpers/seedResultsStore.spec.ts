import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DB_NAME,
  INDEX_KEY,
  STORE,
  clearResultsStore,
  seedResultsStore,
} from './seedResultsStore'

function getAll(): Promise<any[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'id' })
    open.onsuccess = () => {
      const db = open.result
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll()
      req.onsuccess = () => {
        db.close()
        resolve(req.result)
      }
      req.onerror = () => reject(req.error)
    }
    open.onerror = () => reject(open.error)
  })
}

describe('seedResultsStore', () => {
  afterEach(clearResultsStore)

  it('inserts records and mirrors metadata into the localStorage index', async () => {
    const a = { id: 'r_a', name: 'a.zip', size: 3, addedAt: 2, blob: new Blob(['abc']) }
    const b = { id: 'r_b', name: 'b.db', size: 1, addedAt: 1, blob: new Blob(['x']) }
    await seedResultsStore([a, b])

    const rows = await getAll()
    expect(rows.map((r) => r.id).sort()).toEqual(['r_a', 'r_b'])
    expect(rows.find((r) => r.id === 'r_a')!.blob).toBeTruthy()
    expect(JSON.parse(localStorage.getItem(INDEX_KEY)!)).toEqual([
      { id: 'r_a', name: 'a.zip', size: 3, addedAt: 2 },
      { id: 'r_b', name: 'b.db', size: 1, addedAt: 1 },
    ])
  })

  it('clearResultsStore removes the database and the index', async () => {
    await seedResultsStore([{ id: 'r_a', name: 'a.zip', size: 3, addedAt: 2, blob: new Blob(['abc']) }])
    await clearResultsStore()
    expect(localStorage.getItem(INDEX_KEY)).toBeNull()
    expect(await getAll()).toEqual([])
  })
})
