import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { addResult, deleteResult, formatSize, listResults, saveDownloadedResult } from '../src/data/results';
import { listBackendResults, downloadBackendResult } from '../src/api/resultsApi';

const storage = window.localStorage;
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('localStorage', storage);
  storage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('rebuilds the study catalog from IndexedDB and deletes from both stores', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
  const first = await addResult(new File(['abc'], 'cohort.db'));
  now.mockReturnValue(2000);
  const second = await addResult(new File(['def'], 'study.db'));
  expect(await listResults()).toEqual([second, first]);
  storage.setItem('results-viewer:index', 'corrupt');
  expect(await listResults()).toEqual([second, first]);
  await deleteResult(second.id);
  expect(await listResults()).toEqual([first]);
  storage.clear();
  expect(await listResults()).toEqual([first]);
});

it('replaces an existing download without duplicating catalog rows', async () => {
  const entry = { id: 'one', name: 'original.db', size: 1024 };
  await saveDownloadedResult(entry, new Blob(['old']));
  const next = await saveDownloadedResult({ ...entry, name: 'latest.db' }, new Blob(['new']));
  expect(await listResults()).toEqual([next]);
  storage.clear();
  expect(await listResults()).toEqual([next]);
  expect([1023, 1024, 1048576].map(formatSize)).toEqual(['1023 B', '1.0 KB', '1.0 MB']);
});

function pendingRefresh() {
  storage.setItem('atlas_refresh_token', 'old');
  storage.setItem('atlas_oidc_cfg', JSON.stringify({ tokenEndpoint: '/token', clientId: 'host', resource: 'studies' }));
}

it('shares one refresh across concurrent requests and escapes download ids', async () => {
  pendingRefresh();
  const request = vi.fn().mockResolvedValueOnce(Response.json({ access_token: 'new', refresh_token: 'next' }))
    .mockImplementation(async (url: string) => url.endsWith('/download') ? new Response('data') : Response.json([]));
  vi.stubGlobal('fetch', request);
  const [items, blob] = await Promise.all([listBackendResults(), downloadBackendResult('a/b')]);
  expect(items).toEqual([]);
  expect(blob.size).toBe(4);
  expect(storage.getItem('atlas_refresh_token')).toBe('next');
  expect(request).toHaveBeenCalledTimes(3);
  expect(request).toHaveBeenCalledWith(location.origin + '/strategus/results/a%2Fb/download',
    { headers: { Authorization: 'Bearer new' } });
});

it('discards a rejected refresh token and propagates permission failures', async () => {
  pendingRefresh();
  storage.setItem('bearerToken', 'malformed');
  const request = vi.fn().mockResolvedValue(new Response(null, { status: 403 }));
  vi.stubGlobal('fetch', request);
  await expect(listBackendResults()).rejects.toThrow('Failed to list results: 403');
  expect(storage.getItem('atlas_refresh_token')).toBeNull();
  await expect(downloadBackendResult('study')).rejects.toThrow('Failed to download result: 403');
  expect(request.mock.lastCall?.[1].headers).toEqual({});
});

function bearer(secondsLeft: number) {
  const exp = Math.floor(Date.now() / 1000) + secondsLeft;
  return 'fixture.' + btoa(JSON.stringify({ exp })) + '.fixture';
}

it('uses a still-valid token after a network interruption and retries refresh on the next request', async () => {
  pendingRefresh();
  const current = bearer(60);
  const renewed = bearer(3600);
  storage.setItem('bearerToken', current);
  const request = vi.fn()
    .mockRejectedValueOnce(new Error('Token endpoint offline'))
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json({ access_token: renewed }))
    .mockResolvedValueOnce(new Response('archive'))
    .mockResolvedValueOnce(Response.json([]));
  vi.stubGlobal('fetch', request);

  await listBackendResults();
  expect(request.mock.calls[1][1].headers).toEqual({ Authorization: 'Bearer ' + current });
  expect(storage.getItem('atlas_refresh_token')).toBe('old');
  await downloadBackendResult('run');
  expect(request.mock.calls[3][1].headers).toEqual({ Authorization: 'Bearer ' + renewed });
  await listBackendResults();
  expect(request).toHaveBeenCalledTimes(5);
  expect(request.mock.calls[4][1].headers).toEqual({ Authorization: 'Bearer ' + renewed });
});

it.each(['invalid JSON', '{"clientId":"studies"}'])(
  'omits expired credentials when the host refresh config is unusable (%s)', async config => {
    pendingRefresh();
    storage.setItem('atlas_oidc_cfg', config);
    storage.setItem('bearerToken', bearer(-60));
    const request = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', request);
    await expect(listBackendResults()).rejects.toThrow('Failed to list results: 401');
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith(location.origin + '/strategus/results', { headers: {} });
  },
);
