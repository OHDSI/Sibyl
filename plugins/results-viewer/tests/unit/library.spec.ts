import { gzipSync } from 'node:zlib';
import { IDBFactory } from 'fake-indexeddb';
import JSZip from 'jszip';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  addResult, deleteResult, getResultBlob, listResults, loadResultFiles,
} from '../../src/composables/useResultsLibrary';

const cache = new Map<string, string>();

beforeEach(() => {
  cache.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => cache.get(key) ?? null,
    setItem: (key: string, value: string) => cache.set(key, value),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('rebuilds a damaged index from stored blobs and keeps newest results first', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100);
  const first = await addResult(new File(['old'], 'old.db'));
  clock.mockReturnValue(200);
  const second = await addResult(new File(['new'], 'new.db'));

  cache.set('results-viewer:index', '{');
  expect(await listResults()).toEqual([second, first]);
  expect(JSON.parse(cache.get('results-viewer:index')!)).toHaveLength(2);
  await deleteResult(second.id);
  expect(await listResults()).toEqual([first]);
  expect(await getResultBlob(second.id)).toBeNull();
  await expect(loadResultFiles(second.id)).rejects.toThrow('no longer in storage');
});

it.each(['study.db', 'study.db.gz'])('opens %s with a stable database name', async name => {
  const bytes = Uint8Array.of(255, 0, 8);
  const content = name.endsWith('.gz') ? Uint8Array.from(gzipSync(bytes)) : bytes;
  const { id } = await addResult(new File([content], name));
  const files = await loadResultFiles(id);
  expect([...files.keys()]).toEqual(['results.db']);
  expect(new Uint8Array(files.get('results.db')!)).toEqual(bytes);
});

it('extracts nested files from a ZIP and excludes directory entries from progress', async () => {
  const zip = new JSZip();
  zip.file('tables/count.csv', 'n\n42');
  zip.file('metadata.json', '{}');
  const data = await zip.generateAsync({ type: 'arraybuffer' });
  const { id } = await addResult(new File([data], 'study.zip'));
  const progress = vi.fn();
  const files = await loadResultFiles(id, progress);
  expect([...files.keys()].sort()).toEqual(['metadata.json', 'tables/count.csv']);
  expect(new TextDecoder().decode(files.get('tables/count.csv'))).toBe('n\n42');
  expect(progress).toHaveBeenCalledTimes(2);
  expect(progress).toHaveBeenLastCalledWith('Extracting 2 / 2');
});
