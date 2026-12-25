import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/vue';
import { flushPromises } from '@vue/test-utils';
import { createVuetify } from 'vuetify';
import { VFileInput } from 'vuetify/components/VFileInput';
import NetworkApp from '../src/NetworkApp.vue';
import RegisterSiteView from '../src/views/RegisterSiteView.vue';
import StudiesToExecuteView from '../src/views/StudiesToExecuteView.vue';
import { setAuthToken } from '../src/api/authToken';
import { useNetworkStore } from '../src/store/useNetworkStore';
import { useSignupStore } from '../src/store/useSignupStore';

const proxy = '/site/network-api';
const study = { studyId: 'b', name: 'Beta', version: '1.1', status: 'published' };
const studyPackage = {
  strategusUrl: 'https://storage.example.org/spec.json?signature=one',
  renvLockUrl: 'https://storage.example.org/renv.lock?signature=two',
};

beforeEach(() => {
  setActivePinia(createPinia());
  vi.stubGlobal('__networkPluginConfig', { proxyUrl: proxy });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('visualViewport', undefined);
});

afterEach(() => {
  cleanup();
  setAuthToken(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function serve(...responses: Response[]) {
  const request = vi.fn<typeof fetch>();
  for (const response of responses) request.mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', request);
  return request;
}

async function showStudies() {
  // Load the catalog explicitly so this action test is independent of whether
  // the host or the execution panel owns the initial fetch.
  const store = useNetworkStore();
  await store.loadStudies();
  vi.spyOn(store, 'loadStudies').mockResolvedValue();
  render(StudiesToExecuteView, { global: { plugins: [createVuetify()] } });
  await flushPromises();
  expect(screen.getByText('Beta')).toBeTruthy();
}

it('opens both signed files for the selected study without launching a job', async () => {
  const request = serve(
    Response.json([{ ...study, studyId: 'a', name: 'Alpha' }, study]),
    Response.json(studyPackage),
  );
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  await showStudies();
  const beta = within(screen.getByRole('row', { name: /Beta/ }));
  await fireEvent.click(beta.getByRole('button', { name: 'Download package' }));
  await flushPromises();
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    proxy + '/studies', proxy + '/studies/b/package',
  ]);
  expect(open.mock.calls).toEqual([
    [studyPackage.strategusUrl, '_blank'], [studyPackage.renvLockUrl, '_blank'],
  ]);
});

it('reports live progress, blocks another study and releases it when HADES polling fails', async () => {
  setAuthToken('host-token');
  const spec = { analysis: 'incidence' };
  const request = serve(
    Response.json([study, { ...study, studyId: 'g', name: 'Gamma' }]),
    Response.json(studyPackage),
    Response.json(spec),
    Response.json({ jobId: 'job/1' }),
    Response.json({ status: 'RUNNING', currentModule: 'Estimation', modulesCompleted: ['Setup'] }),
    new Response(null, { status: 503 }),
  );
  let resume!: () => void;
  const pause = new Promise<void>(resolve => { resume = resolve; });
  useNetworkStore()._sleep.value = () => pause;
  await showStudies();
  const [run, other] = screen.getAllByRole<HTMLButtonElement>('button', { name: 'Run & submit' });
  const schema = screen.getByRole('textbox', { name: /CDM schema/ });
  const env = screen.getByRole('textbox', { name: /hades env/ });
  await fireEvent.update(schema, '');
  expect(run.disabled).toBe(true);
  await fireEvent.update(schema, 'omop');
  await fireEvent.update(env, 'production');
  await fireEvent.click(run);
  await flushPromises();
  expect(request.mock.calls[2]).toEqual([studyPackage.strategusUrl]);
  expect(request.mock.calls[3][1]?.headers).toMatchObject({ Authorization: 'Bearer host-token' });
  expect(request.mock.calls[3][0]).toBe(location.origin + '/hades-api/jobs');
  expect(request.mock.calls[3][1]?.method).toBe('POST');
  expect(JSON.parse(String(request.mock.calls[3][1]?.body))).toEqual({
    name: 'b', cdmSchema: 'omop', envName: 'production', spec,
  });
  expect(screen.getByText('Running: Estimation (1 modules done)')).toBeTruthy();
  expect(other.disabled).toBe(true);
  resume();
  await flushPromises();
  expect(screen.getByText('hades-api /jobs/job%2F1 failed: 503')).toBeTruthy();
  expect(other.disabled).toBe(false);
  expect(request.mock.calls.slice(4).map(([url]) => url)).toEqual([
    location.origin + '/hades-api/jobs/job%2F1',
    location.origin + '/hades-api/jobs/job%2F1',
  ]);
});

it('resumes pending registration, survives a proxy error and stops polling after approval', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const request = serve(
    Response.json({ status: 'pending' }),
    new Response('<html>Unavailable</html>', { status: 502 }),
    Response.json({ status: 'active' }),
  );
  render(RegisterSiteView, { global: { plugins: [createVuetify()] } });
  await flushPromises();
  await vi.advanceTimersByTimeAsync(5000);
  await flushPromises();
  expect(screen.getByText(/non-JSON response .*502/)).toBeTruthy();
  expect(screen.getByText(/Awaiting coordinator approval/)).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
  await flushPromises();
  expect(screen.queryByText(/non-JSON response/)).toBeNull();
  expect(screen.getByText(/registered and connected/)).toBeTruthy();
  await vi.advanceTimersByTimeAsync(15000);
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    proxy + '/signup/state', proxy + '/signup/status', proxy + '/signup/status',
  ]);
});

it('preserves signup state after a failed request and clears the error after retry', async () => {
  const request = serve(
    new Response(null, { status: 503, statusText: 'Service unavailable' }),
    Response.json({}),
    Response.json({}),
  );
  const store = useSignupStore();
  const contact = { name: 'Clinic', contact: 'contact@example.org' };
  await expect(store.signup(contact)).rejects.toMatchObject({ status: 503, code: 'UNKNOWN' });
  expect(store.status).toBe('none');
  expect(store.error).toBe('Service unavailable');
  await store.signup(contact);
  expect(request.mock.calls[1]).toEqual([proxy + '/signup', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(contact),
  }]);
  expect(store.error).toBeNull();
  expect(store.status).toBe('pending');
  await store.poll();
  expect(store.status).toBe('pending');
});

it('shows the requested site’s submission history on the main screen and clears it for an empty site', async () => {
  const submission = {
    studyId: 'incidence', siteId: 'clinic', status: 'complete', version: 4,
    files: [{ filename: 'result.db' }, { filename: 'outcomes.db' }],
  };
  const request = vi.fn<typeof fetch>().mockImplementation(async url => {
    if (url === '/plugins/execution-api/execution/capabilities') return Response.json({mode: 'legacy', datasets: [], discovery: false});
    if (url === proxy + '/studies') return Response.json([study]);
    if (url === proxy + '/sites/clinic/submissions') return Response.json([submission]);
    return Response.json([]);
  });
  vi.stubGlobal('fetch', request);
  render(NetworkApp, { global: { plugins: [createVuetify({ components: { VFileInput } })] } });
  await flushPromises();
  const field = screen.getByRole('textbox', { name: /Site ID/ });
  await fireEvent.update(field, 'clinic');
  await fireEvent.keyUp(field, { key: 'Enter' });
  await flushPromises();
  const history = within(screen.getByRole('row', { name: /incidence/ }));
  expect(history.getByText('complete')).toBeTruthy();
  expect(history.getByText('4')).toBeTruthy();
  expect(history.getByText('2')).toBeTruthy();

  await fireEvent.update(field, 'new-site');
  await fireEvent.keyUp(field, { key: 'Enter' });
  await flushPromises();
  expect(request.mock.calls.map(([url]) => url)).toContain(proxy + '/sites/new-site/submissions');
  expect(screen.queryByText('incidence')).toBeNull();
});
