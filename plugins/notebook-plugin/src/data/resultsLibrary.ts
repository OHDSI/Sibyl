// Read-only reader for the results library that Studies and the results-viewer
// own. All three plugins run in the same browser origin and share one IndexedDB
// store (`results-viewer` / `results`, key `id`) plus a localStorage mirror of
// the metadata. Keep the constants below in sync with
// plugins/studies/src/data/results.ts and the results-viewer's
// composables/useResultsLibrary.ts (both duplicate them for the same reason:
// results-viewer is a published npm package, not a workspace dependency).
//
// This module NEVER writes, updates or deletes records and NEVER writes or
// removes `localStorage['results-viewer:index']`; it only reads that string, as
// a cheap "did the library change?" signal.

export const DB_NAME = 'results-viewer'
export const DB_VERSION = 1
export const STORE = 'results'
export const INDEX_KEY = 'results-viewer:index'

export interface StoredResult {
  id: string
  name: string
  size: number
  addedAt: number // epoch ms
  blob: Blob
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    // Same upgrade handler as Studies so whichever plugin opens a fresh browser
    // profile first creates an identical, empty store.
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error(`Opening IndexedDB "${DB_NAME}" was blocked`))
  })
}

/**
 * Every result stored in this browser, with its file Blob. Order is the store's
 * key order (callers sort). Resolves to `[]` when the database or the store
 * does not exist. The Blobs are handles; no bytes are read here.
 */
export async function listStoredResults(): Promise<StoredResult[]> {
  const db = await openDb()
  try {
    if (!db.objectStoreNames.contains(STORE)) return []
    return await new Promise<StoredResult[]>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).getAll()
      req.onsuccess = () =>
        resolve(
          (req.result as StoredResult[]).map(({ id, name, size, addedAt, blob }) => ({
            id,
            name,
            size,
            addedAt,
            blob,
          })),
        )
      req.onerror = () => reject(req.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    // Always release the connection: an open connection blocks deleteDatabase
    // and version upgrades issued by the other plugins.
    db.close()
  }
}

/**
 * The raw `localStorage['results-viewer:index']` string, used only to detect
 * that the library changed. Empty string when absent or when storage is
 * unavailable.
 */
export function readIndexSignature(): string {
  try {
    return localStorage.getItem(INDEX_KEY) ?? ''
  } catch {
    return ''
  }
}
