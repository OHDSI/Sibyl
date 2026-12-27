import { afterEach, expect, it, vi } from 'vitest';
import { authHeaders, ensureAuthToken, setAuthToken } from '../src/api/authToken';

function token(aud: string, seconds = 3600) {
  const payload = { aud, exp: Math.floor(Date.now() / 1000) + seconds };
  return 'fixture.' + btoa(JSON.stringify(payload)) + '.fixture';
}

afterEach(() => {
  setAuthToken(null);
  vi.unstubAllGlobals();
});

it('uses a native host token directly and clears headers on sign-out', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const native = token('authenticated');
  setAuthToken(native);
  await ensureAuthToken();
  expect(authHeaders()).toEqual({ Authorization: 'Bearer ' + native });
  setAuthToken(null);
  await ensureAuthToken();
  expect(authHeaders()).toEqual({});
  expect(fetch).not.toHaveBeenCalled();
});

it('shares one exchange across concurrent queries and refreshes near expiry', async () => {
  const short = token('authenticated', 10);
  const fresh = token('authenticated');
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ access_token: short }))
    .mockResolvedValueOnce(Response.json({ access_token: fresh }));
  vi.stubGlobal('fetch', fetch);
  const host = token('atlas');
  setAuthToken(host);
  await Promise.all([ensureAuthToken(), ensureAuthToken()]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(location.origin + '/trex-token', {
    method: 'POST', headers: { Authorization: 'Bearer ' + host },
  });
  expect(authHeaders()).toEqual({ Authorization: 'Bearer ' + short });
  await ensureAuthToken();
  await ensureAuthToken();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(authHeaders()).toEqual({ Authorization: 'Bearer ' + fresh });
});

it('retries a failed exchange and drops the cached token when hosts change', async () => {
  const native = token('authenticated');
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ access_token: native }));
  vi.stubGlobal('fetch', fetch);
  setAuthToken(token('atlas'));
  await ensureAuthToken();
  await ensureAuthToken();
  expect(authHeaders()).toEqual({ Authorization: 'Bearer ' + native });
  const second = token('other');
  setAuthToken(second);
  expect(authHeaders()).toEqual({ Authorization: 'Bearer ' + second });
});

it('does not apply a late exchange after switching users', async () => {
  let release!: (response: Response) => void;
  vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => { release = resolve; }));
  setAuthToken(token('first'));
  const first = ensureAuthToken();
  const second = token('second');
  setAuthToken(second);
  release(Response.json({ access_token: 'first-native' }));
  await expect(first).rejects.toThrow('identity changed');
  expect(authHeaders()).toEqual({ Authorization: 'Bearer ' + second });
});

it('requests local studies from the host without a client-side token exchange', async () => {
  const { listLocalItems } = await import('../src/data/local');
  const network = vi.fn();
  const host = vi.fn(async () => Response.json({ data: {
    allNotebookDocuments: { nodes: [{ rowId: 'one', name: 'Study' }] },
    allNotebookAnalysisDefinitions: { nodes: [] },
  } }));
  vi.stubGlobal('fetch', network);
  vi.stubGlobal('ohdsiRequest', host);
  setAuthToken(token('atlas'));
  expect((await listLocalItems()).map((item) => item.id)).toEqual(['one']);
  expect(host).toHaveBeenCalledTimes(2);
  expect(network).not.toHaveBeenCalled();
});
