import { createPinia, setActivePinia } from 'pinia';
import { expect, it, vi } from 'vitest';
import scenario from '../../../../central/shared/tests/fixtures/submission.v1.json';
import { ApiClient } from '../../src/api/client';
import { useNetworkStore } from '../../src/store/useNetworkStore';

const { filename, url } = scenario.pending.urls[0];

it.each([
  { drift: 'renamed url', urls: [{ filename, uploadUrl: url }] },
  { drift: 'empty url', urls: [{ filename, url: '' }] },
  { drift: 'missing urls', urls: undefined },
])('stops before upload or completion on a reservation with $drift', async ({ urls }) => {
  setActivePinia(createPinia());
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ ...scenario.pending, urls }, { status: 201 }));
  const store = useNetworkStore(new ApiClient('/network-api', () => null, fetch));
  store._exportGz.value = vi.fn();
  await expect(store.submitRun(scenario.study.studyId, 'job-1')).rejects.toThrow('no upload url returned');
  expect(store._exportGz.value).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
});
