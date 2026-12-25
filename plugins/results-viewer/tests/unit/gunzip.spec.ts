import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { expandGzEntries, gunzipBuffer } from '../../src/webr/gunzip';

function compress(bytes: Uint8Array) {
  return Uint8Array.from(gzipSync(bytes)).buffer;
}

describe('result archive expansion', () => {
  it('preserves binary data, nested paths and unrelated compressed files', async () => {
    const bytes = Uint8Array.of(0, 255, 128, 42);
    const db = compress(bytes);
    const metadata = compress(new TextEncoder().encode('{}'));
    const files = new Map([
      ['nested/results.db.gz', db],
      ['empty.db.gz', compress(new Uint8Array())],
      ['metadata.json.gz', metadata],
      ['plain.db', bytes.buffer],
    ]);

    const expanded = await expandGzEntries(files);
    expect(expanded.size).toBe(4);
    expect(expanded.has('nested/results.db.gz')).toBe(false);
    expect(new Uint8Array(expanded.get('nested/results.db')!)).toEqual(bytes);
    expect(expanded.get('empty.db')?.byteLength).toBe(0);
    expect(expanded.get('metadata.json.gz')).toBe(metadata);
    expect(expanded.get('plain.db')).toBe(bytes.buffer);
    expect(files.get('nested/results.db.gz')).toBe(db);
  });

  it('rejects a truncated gzip stream', async () => {
    const db = compress(Uint8Array.of(1, 2, 3));
    await expect(gunzipBuffer(db.slice(0, -4))).rejects.toThrow();
  });

  it('rejects the archive if a later database is corrupt', async () => {
    const files = new Map([
      ['first.db.gz', compress(Uint8Array.of(1))],
      ['broken.db.gz', Uint8Array.of(1, 2, 3).buffer],
    ]);
    await expect(expandGzEntries(files)).rejects.toThrow();
    expect([...files.keys()]).toEqual(['first.db.gz', 'broken.db.gz']);
  });
});
