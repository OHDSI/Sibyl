// Test helper: seeds the results library that the results-viewer / studies
// plugins own (IndexedDB `results-viewer` v1, store `results`, plus the
// `results-viewer:index` localStorage mirror) so specs can exercise code that
// reads it. Mirrors plugins/studies/src/data/results.ts.
//
// Usage in a spec (vitest, happy-dom):
//   import 'fake-indexeddb/auto'
//   import { seedResultsStore, clearResultsStore } from '../helpers/seedResultsStore'

export const DB_NAME = 'results-viewer'
export const DB_VERSION = 1
export const STORE = 'results'
export const INDEX_KEY = 'results-viewer:index'

export interface SeedRecord {
  id: string
  name: string
  size: number
  addedAt: number
  blob: Blob
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/**
 * Insert `records` into the `results` store and write the localStorage index
 * (metadata only, same order as given) exactly as the Studies plugin does.
 * Records already in the store are kept; the index is replaced by `records`.
 */
export async function seedResultsStore(records: SeedRecord[]): Promise<void> {
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      const store = tx.objectStore(STORE)
      for (const r of records) store.put(r)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
  localStorage.setItem(
    INDEX_KEY,
    JSON.stringify(records.map(({ id, name, size, addedAt }) => ({ id, name, size, addedAt }))),
  )
}

/** Delete the whole database and the localStorage index (test isolation). */
export async function clearResultsStore(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
    req.onblocked = () => resolve()
  })
  localStorage.removeItem(INDEX_KEY)
}
