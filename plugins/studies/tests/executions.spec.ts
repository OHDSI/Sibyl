import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { createVuetify } from 'vuetify';
import StudiesApp from '../src/StudiesApp.vue';
import { setAuthToken } from '../src/api/authToken';
import { runKey } from '../../../packages/study-package/src/browser.ts';

enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.stubGlobal('localStorage', window.localStorage);
  localStorage.clear();
  setAuthToken('host-token');
  history.replaceState({}, '', '/?runId=first');
});
afterEach(() => {
  setAuthToken(null);
  history.replaceState({}, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function start(fetch: typeof window.fetch) {
  vi.stubGlobal('fetch', fetch);
  const wrapper = mount(StudiesApp, {
    global: {
      plugins: [createVuetify()],
      provide: { studiesHostCtx: {} },
      stubs: { LocalTab:true, ResultsTab:true },
    },
  });
  await vi.waitFor(() => expect(wrapper.text()).toContain('Run first'));
  async function click(label: string) {
    const button = wrapper.findAll('button').find(b => b.text() === label)!;
    expect(button.attributes('disabled')).toBeUndefined();
    await button.trigger('click');
  }
  return {wrapper, click};
}

it('opens a run directly, reads logs and keeps the original visible after retry', async () => {
  const first = { id:'first', studyId:'study', datasetId:'clinic', status:'running', revision:'rev' };
  const second = {...first, id:'second', status:'completed'};
  const request = vi.fn(async (path: string) => {
    switch (path) {
      case '/plugins/ohdsi/execution/capabilities': return Response.json({mode:'prefect'});
      case '/plugins/ohdsi/execution/runs': return Response.json([first]);
      case '/plugins/ohdsi/execution/runs/first': return Response.json(first);
      case '/plugins/ohdsi/execution/runs/first/logs': return Response.json({logs:['Working','Still working']});
      case '/plugins/ohdsi/execution/runs/first/cancel':
        first.status = 'cancelled';
        return Response.json(first);
      case '/plugins/ohdsi/execution/runs/first/retry':
      case '/plugins/ohdsi/execution/runs/second': return Response.json(second);
      case '/plugins/ohdsi/execution/runs/second/results': return new Response('archive');
      default: throw Error(path);
    }
  });
  const {wrapper,click} = await start(request);
  await click('View logs');
  await vi.waitFor(() => expect(wrapper.text()).toContain('Still working'));
  await click('Cancel run');
  await vi.waitFor(() => expect(wrapper.text()).toContain('cancelled'));
  expect(request).toHaveBeenCalledWith('/plugins/ohdsi/execution/runs/first/cancel', {
    method:'POST',headers:{Authorization:'Bearer host-token'},
  });
  await click('Retry');
  await vi.waitFor(() => expect(wrapper.text()).toContain('Run second'));
  expect(wrapper.text()).not.toContain('Still working');
  expect(localStorage.getItem(runKey)).toBe('second');
  expect(location.search).toContain('runId=second');
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:result');
  await click('Download results');
  await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
  await click('first');
  await vi.waitFor(() => expect(wrapper.text()).toContain('Run first'));
  expect(wrapper.text()).toContain('Retry');
});

it('keeps legacy job progress and logs readable after capability fallback', async () => {
  const job = {jobId:'first', status:'RUNNING', databaseName:'old', currentModule:'Generate', logTail:['Installed']};
  const request = vi.fn(async (path: string) => {
    switch (path) {
      case '/plugins/ohdsi/execution/capabilities': return new Response(null, {status:404});
      case '/plugins/hades-api/hades-api/jobs': return Response.json({jobs:[job]});
      case '/plugins/hades-api/hades-api/jobs/first': return Response.json(job);
      default: throw Error(path);
    }
  });
  const {wrapper,click} = await start(request);
  expect(wrapper.text()).toContain('Generate');
  expect(wrapper.text()).not.toContain('Cancel run');
  await click('View logs');
  await vi.waitFor(() => expect(wrapper.text()).toContain('Installed'));
  request.mockResolvedValueOnce(new Response(null, {status:404})).mockResolvedValueOnce(new Response(null, {status:503}));
  await click('Refresh');
  await vi.waitFor(() => expect(wrapper.text()).toContain('Cannot load legacy jobs (503)'));
});

it('loads legacy jobs from the root mount when the host sets its own proxy', async () => {
  vi.stubGlobal('__networkPluginConfig', { proxyUrl: location.origin + '/network-api' });
  const request = vi.fn(async () => Response.json({ jobs: [] }));
  vi.stubGlobal('fetch', request);
  try {
    const { legacyJobs } = await import('../src/api/execution');
    await expect(legacyJobs()).resolves.toEqual([]);
    expect(request).toHaveBeenCalledWith('/hades-api/jobs', expect.any(Object));
  } finally {
    vi.unstubAllGlobals();
  }
});
