import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { useSignupStore } from '../src/store/useSignupStore';
import { useNetworkStore } from '../src/store/useNetworkStore';
import Register from '../src/views/RegisterSiteView.vue';
import Submit from '../src/views/SubmitResultsView.vue';
import Studies from '../src/views/StudiesToExecuteView.vue';
import History from '../src/views/MySubmissionsView.vue';
import { ApiClient } from '../src/api/client';

enableAutoUnmount(afterEach);
beforeEach(() => { setActivePinia(createPinia()); });
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const field = { props: ['modelValue'], template: '<input />' };
const upload = { ...field };
const options = { global: { stubs: {
  AtlasSelect: field, VFileInput: upload, AtlasTextField: field,
  AtlasButton: { template: '<button><slot /></button>' },
  AtlasAlert: { template: '<aside><slot /></aside>' },
  AtlasDataTable: { props: ['items'], template: '<div><slot v-for="item in items" name="item.action" :item="item"/></div>' },
} } };

it('polls a pending registration and stops when the view unmounts', async () => {
  vi.useFakeTimers();
  const store = useSignupStore();
  vi.spyOn(store, 'refreshState').mockResolvedValue();
  const poll = vi.spyOn(store, 'poll').mockResolvedValue();
  const signup = vi.spyOn(store, 'signup').mockImplementation(async () => { store.status = 'pending'; });
  const view = mount(Register, options);
  const fields = view.findAllComponents(field);
  fields[0].vm.$emit('update:modelValue', 'Clinic');
  fields[1].vm.$emit('update:modelValue', 'contact@example.org');
  await flushPromises();
  await view.get('button').trigger('click');
  await flushPromises();
  expect(signup).toHaveBeenCalledWith({ name: 'Clinic', contact: 'contact@example.org' });
  expect(view.text()).toContain('Awaiting coordinator approval');
  await view.get('button').trigger('click');
  await vi.advanceTimersByTimeAsync(5000);
  expect(poll).toHaveBeenCalledTimes(2);
  view.unmount();
  await vi.advanceTimersByTimeAsync(10000);
  expect(poll).toHaveBeenCalledTimes(2);
});

function studyStore() {
  const store = useNetworkStore();
  vi.spyOn(store, 'loadStudies').mockResolvedValue();
  store.studies = [{ studyId: 'a', name: 'Example', version: '1' }] as typeof store.studies;
  return store;
}

it('retains the selected files after a timeout and clears them on retry', async () => {
  const store = studyStore();
  const submit = vi.spyOn(store, 'submit').mockRejectedValueOnce(new Error('timeout'))
    .mockResolvedValueOnce({ version: 2 } as Awaited<ReturnType<typeof store.submit>>);
  const view = mount(Submit, options);
  const file = new File(['data'], 'result.db');
  const fields = view.findAllComponents(field);
  fields[0].vm.$emit('update:modelValue', 'a');
  view.getComponent(upload).vm.$emit('update:modelValue', [file]);
  await flushPromises();
  await view.get('button').trigger('click');
  await flushPromises();
  expect(view.text()).toContain('timeout');
  await view.get('button').trigger('click');
  await flushPromises();
  expect(submit.mock.calls).toEqual([['a', [file]], ['a', [file]]]);
  expect(view.text()).toContain('Submitted version 2');
  expect(view.get('button').attributes('disabled')).toBeDefined();
});

it('only uploads completed runs', async () => {
  const store = studyStore();
  vi.spyOn(store, 'runStudy').mockResolvedValue('job');
  vi.spyOn(store, 'awaitJob').mockRejectedValueOnce(new Error('cancelled'))
    .mockResolvedValueOnce({ status: 'COMPLETED' } as Awaited<ReturnType<typeof store.awaitJob>>);
  const upload = vi.spyOn(store, 'submitRun').mockResolvedValue({ version: 3 } as Awaited<ReturnType<typeof store.submitRun>>);
  const view = mount(Studies, options);
  const run = view.findAll('button')[1];
  await run.trigger('click');
  await flushPromises();
  expect(view.text()).toContain('cancelled');
  expect(upload).not.toHaveBeenCalled();
  await run.trigger('click');
  await flushPromises();
  expect(upload.mock.calls).toEqual([['a', 'job']]);
  expect(view.text()).toContain('Submitted version 3');
});

it('queries submission history for the entered site only', async () => {
  const store = useNetworkStore();
  const load = vi.spyOn(store, 'loadMySubmissions').mockResolvedValue();
  const view = mount(History, options);
  await view.get('input').trigger('keyup.enter');
  view.getComponent(field).vm.$emit('update:modelValue', 'clinic');
  await view.get('input').trigger('keyup.enter');
  expect(load.mock.calls).toEqual([['clinic']]);
});

it('never completes a submission when the signed upload is denied', async () => {
  const api = new ApiClient('/proxy', () => null);
  const post = vi.spyOn(api, 'post').mockResolvedValue({ urls: [{ filename: 'a.db', url: '/upload' }] });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 403 })));
  const store = useNetworkStore(api);
  await expect(store.submit('a', [new File([], 'a.db')])).rejects.toThrow('upload failed (403)');
  expect(post).toHaveBeenCalledOnce();
  expect(post.mock.calls[0][0]).toBe('/studies/a/submissions');
});

it('retries a denied specification download without launching a partial job', async () => {
  const api = new ApiClient('/proxy', () => null);
  vi.spyOn(api, 'get').mockResolvedValue({ strategusUrl: '/spec' });
  const store = useNetworkStore(api);
  const execute = vi.fn().mockResolvedValue('job');
  store._hades.value = { execute, getJob: vi.fn() };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ modules: [] })));
  const options = { cdmSchema: 'cdm', envName: 'local' };
  await expect(store.runStudy('trial', options)).rejects.toThrow('fetch spec failed (403)');
  expect(execute).not.toHaveBeenCalled();
  await expect(store.runStudy('trial', options)).resolves.toBe('job');
  expect(execute.mock.calls).toEqual([[{ ...options, name: 'trial', spec: { modules: [] } }]]);
});

it('does not signal completion if the metadata export fails', async () => {
  const api = new ApiClient('/proxy', () => null);
  const post = vi.spyOn(api, 'post').mockResolvedValue({ urls: [{ filename: 'results.db.gz', url: '/put' }] });
  const store = useNetworkStore(api);
  const request = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', request);
  await expect(store.submitRun('trial', 'job')).rejects.toThrow('export-gz failed (503)');
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ jobId: 'job', uploadUrl: '/put' });
  expect(post).toHaveBeenCalledOnce();
});

it('shows a failed download in the Atlas alert and clears it on retry', async () => {
  const store = studyStore();
  vi.spyOn(store, 'getPackage').mockRejectedValueOnce(new Error('Package unavailable'))
    .mockResolvedValueOnce({ studyId: 'a', strategusUrl: '/spec', renvLockUrl: '/lock' });
  const open = vi.fn();
  vi.stubGlobal('open', open);
  const view = mount(Studies, options);
  await view.get('button').trigger('click');
  await flushPromises();
  expect(view.get('aside').text()).toContain('Package unavailable');
  expect(open).not.toHaveBeenCalled();
  await view.get('button').trigger('click');
  await flushPromises();
  expect(view.find('aside').exists()).toBe(false);
  expect(open.mock.calls).toEqual([['/spec', '_blank'], ['/lock', '_blank']]);
});
