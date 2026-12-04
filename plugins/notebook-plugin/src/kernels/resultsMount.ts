// Makes the browser's results library visible to R inside WebR.
//
// R runs in a worker and cannot call IndexedDB (async only), so the kernel
// wrapper reads the stored results on the main thread and exposes them through
// WebR's virtual filesystem (research R1):
//
//   /d2e/results/<id>        one file per stored result, named by result id
//   /d2e/results-index.json  [{ id, name, size, addedAt }, ...]
//
// Default path: `FS.mount('WORKERFS', { packages: [...] }, '/d2e/results')` - lazy,
// read-only views of the Blobs, no bytes copied up front. webR 0.5.8 accepts only
// the `packages` form for WORKERFS (`{ blobs: [...] }` throws "You must use the
// `packages` key"), and a mountpoint can be mounted only once, so all results go
// into ONE package: a single Blob made by concatenating the stored Blobs (by
// reference, not copied) plus metadata giving each file's byte range (spike T006).
// Fallback path: if that mount throws (spike T006 decides whether the notebook's
// WebR channel supports it), each blob's bytes are written with `FS.writeFile`.
// That copies whole results into WASM memory, so it is only attempted after
// WORKERFS failed, and a warning is logged once.
//
// The mechanism lives in `mountBlobs` / `unmountBlobs` below; swapping the
// strategy (e.g. once T006 settles it) touches only those two functions.

import {
  listStoredResults as defaultListStoredResults,
  readIndexSignature as defaultReadIndexSignature,
  type StoredResult,
} from '../data/resultsLibrary'

export const RESULTS_ROOT = '/d2e'
export const RESULTS_DIR = '/d2e/results'
export const RESULTS_INDEX_PATH = '/d2e/results-index.json'

/** webR's WORKERFS mount options: Emscripten file-packager style (one blob + byte ranges). */
export interface WorkerFsMountOptions {
  packages: { blob: Blob; metadata: { files: { filename: string; start: number; end: number }[] } }[]
}

/** The slice of webR's `FS` API this module uses. */
export interface WebRFsLike {
  mkdir(path: string): Promise<unknown>
  mount(type: 'WORKERFS', options: WorkerFsMountOptions, mountpoint: string): Promise<unknown>
  unmount(mountpoint: string): Promise<unknown>
  /** webR's writeFile takes bytes; a string would be mangled by the channel. */
  writeFile(path: string, data: Uint8Array): Promise<unknown>
  unlink?(path: string): Promise<unknown>
}

/** What the kernel wrapper hands over: any object exposing webR's `FS`. */
export interface WebRLike {
  FS: WebRFsLike
}

export interface ResultsMountDeps {
  listStoredResults: () => Promise<StoredResult[]>
  readIndexSignature: () => string
}

export interface ResultsMount {
  /**
   * Bring the WebR filesystem in line with the browser library. No-op when the
   * library's index string is unchanged since the last successful refresh and
   * the WebR instance is the same one. Never throws: failures are logged and
   * the next call retries.
   */
  refresh(): Promise<void>
  /** Forget what was mounted (kernel disconnected / WebR instance replaced). */
  reset(): void
}

type MountMode = 'none' | 'workerfs' | 'copy'

// Result ids become file names; refuse anything that could escape the directory.
function isSafeId(id: unknown): id is string {
  return typeof id === 'string' && id !== '' && id !== '.' && id !== '..' && !/[/\\\0]/.test(id)
}

async function ensureDir(fs: WebRFsLike, path: string): Promise<void> {
  try {
    await fs.mkdir(path)
  } catch {
    // Already exists (emscripten throws EEXIST). A genuine failure surfaces on
    // the mount / write that follows.
  }
}

/**
 * THE mount mechanism. Exposes `records` under RESULTS_DIR, one file per id.
 * Returns how it was done so the caller can later undo it.
 */
async function mountBlobs(
  fs: WebRFsLike,
  records: StoredResult[],
  opts: { skipWorkerfs: boolean },
  onWorkerfsFailure: (err: unknown) => void,
): Promise<MountMode> {
  if (records.length === 0) return 'none'
  if (!opts.skipWorkerfs) {
    try {
      let offset = 0
      const files = records.map((r) => {
        const file = { filename: `/${r.id}`, start: offset, end: offset + r.blob.size }
        offset += r.blob.size
        return file
      })
      await fs.mount(
        'WORKERFS',
        { packages: [{ blob: new Blob(records.map((r) => r.blob)), metadata: { files } }] },
        RESULTS_DIR,
      )
      return 'workerfs'
    } catch (err) {
      onWorkerfsFailure(err)
    }
  }
  // Fallback: copy bytes. Roll back partial writes so a failed attempt leaves
  // nothing half-staged.
  const written: string[] = []
  try {
    for (const r of records) {
      const path = `${RESULTS_DIR}/${r.id}`
      const bytes = new Uint8Array(await r.blob.arrayBuffer())
      await fs.writeFile(path, bytes)
      written.push(path)
    }
  } catch (err) {
    await removeFiles(fs, written)
    throw err
  }
  return 'copy'
}

async function removeFiles(fs: WebRFsLike, paths: string[]): Promise<void> {
  if (!fs.unlink) return
  for (const p of paths) {
    try {
      await fs.unlink(p)
    } catch {
      // best effort
    }
  }
}

async function unmountBlobs(fs: WebRFsLike, mode: MountMode, copiedIds: string[]): Promise<void> {
  if (mode === 'workerfs') {
    await fs.unmount(RESULTS_DIR)
  } else if (mode === 'copy') {
    await removeFiles(fs, copiedIds.map((id) => `${RESULTS_DIR}/${id}`))
  }
}

export function createResultsMount(
  getWebR: () => WebRLike | null | undefined,
  deps: Partial<ResultsMountDeps> = {},
): ResultsMount {
  const listStoredResults = deps.listStoredResults ?? defaultListStoredResults
  const readIndexSignature = deps.readIndexSignature ?? defaultReadIndexSignature

  // State describing what the CURRENT WebR instance has mounted.
  let mountedInto: WebRLike | null = null
  let mountedSignature: string | null = null
  let mountedMode: MountMode = 'none'
  let mountedIds: string[] = []

  // Survive reset(): a WebR channel that cannot do WORKERFS will not start
  // doing so on the next instance, and the warning should appear once.
  let workerfsFailed = false
  let warned = false

  const warnFallbackOnce = (err: unknown) => {
    workerfsFailed = true
    if (!warned) {
      warned = true
      console.warn(
        '[results] WORKERFS mount of stored results failed; falling back to copying result files into WebR memory (large results will use more memory).',
        err,
      )
    }
  }

  async function writeIndex(fs: WebRFsLike, records: StoredResult[]): Promise<void> {
    const index = records.map(({ id, name, size, addedAt }) => ({ id, name, size, addedAt }))
    // Bytes, not a string: webR's FS.writeFile turns a string into garbage (spike T006).
    await fs.writeFile(RESULTS_INDEX_PATH, new TextEncoder().encode(JSON.stringify(index)))
  }

  async function doRefresh(): Promise<void> {
    const webR = getWebR()
    if (!webR?.FS) return
    const fs = webR.FS

    // A different WebR instance has none of our files, whatever we remember.
    if (mountedInto !== webR) {
      mountedInto = webR
      mountedSignature = null
      mountedMode = 'none'
      mountedIds = []
    }

    const signature = readIndexSignature()
    if (mountedSignature !== null && mountedSignature === signature) return

    try {
      await unmountBlobs(fs, mountedMode, mountedIds)
      mountedMode = 'none'
      mountedIds = []

      const records = (await listStoredResults()).filter((r) => {
        if (isSafeId(r.id)) return true
        console.warn('[results] skipping stored result with unusable id', r.id)
        return false
      })

      await ensureDir(fs, RESULTS_ROOT)
      await ensureDir(fs, RESULTS_DIR)

      try {
        mountedMode = await mountBlobs(fs, records, { skipWorkerfs: workerfsFailed }, warnFallbackOnce)
        mountedIds = records.map((r) => r.id)
      } catch (err) {
        // Nothing could be staged: do not advertise results R cannot read.
        mountedMode = 'none'
        mountedIds = []
        await writeIndex(fs, []).catch(() => {})
        throw err
      }

      await writeIndex(fs, records)
      mountedSignature = signature
    } catch (err) {
      // Cell execution must proceed; the next refresh() retries. The old mount may already
      // be gone (unmounted above), so the index must not keep advertising its files: R would
      // report them as available and then fail with "the file is missing".
      mountedSignature = null
      await writeIndex(fs, []).catch(() => {})
      console.warn('[results] could not expose stored results to R:', err)
    }
  }

  // Serialise: connect() and execute() may both ask while a refresh is running.
  let chain: Promise<void> = Promise.resolve()

  return {
    refresh() {
      const next = chain.then(doRefresh, doRefresh)
      chain = next
      return next
    },
    reset() {
      mountedInto = null
      mountedSignature = null
      mountedMode = 'none'
      mountedIds = []
    },
  }
}
