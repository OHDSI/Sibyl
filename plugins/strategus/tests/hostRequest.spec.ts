import { afterEach, expect, it, vi } from 'vitest';
import { GraphqlClient } from '../src/api/graphqlClient';
import { fetchCohortDefinitionList, fetchCohortDefinitionExpression } from '../src/api/webapiClient';
import { setAuthToken } from '../src/api/authToken';

afterEach(() => { vi.unstubAllGlobals(); setAuthToken(null); });

it('sends named operations to the host and respects a denial', async () => {
  const host = vi.fn()
    .mockResolvedValueOnce(Response.json([{ id: 8, name: 'A' }]))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ data: { ok: true } }));
  const network = vi.fn();
  vi.stubGlobal('ohdsiRequest', host);
  vi.stubGlobal('fetch', network);
  expect(await fetchCohortDefinitionList()).toHaveLength(1);
  await expect(fetchCohortDefinitionExpression(8)).rejects.toThrow('403');
  expect(await new GraphqlClient('/trex/graphql').request('query { ok }')).toEqual({ ok: true });
  expect(host.mock.calls.map(([op]) => op)).toEqual(['cohorts', 'cohort', 'graphql']);
  expect(network).not.toHaveBeenCalled();
});

it.each([401, 403])('legacy WebAPI does not retry %s with another credential', async (status) => {
  const network = vi.fn().mockResolvedValue(new Response(null, { status }));
  vi.stubGlobal('fetch', network);
  setAuthToken('host');
  await expect(fetchCohortDefinitionList()).rejects.toThrow(String(status));
  expect(network).toHaveBeenCalledTimes(1);
});
