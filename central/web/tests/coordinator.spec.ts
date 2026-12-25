import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { fireEvent, within } from '@testing-library/vue';
import { VTextField } from 'vuetify/components/VTextField';
import { vuetify } from '../src/plugins/vuetify';
import { ApiClient } from '../src/api/client';
import { useSitesStore } from '../src/stores/sites';
import RegisterSite from '../src/components/RegisterSiteDialog.vue';
import Sites from '../src/views/SitesView.vue';
import Studies from '../src/views/StudiesView.vue';
import { useStudiesStore } from '../src/stores/studies';
import { useSubmissionsStore } from '../src/stores/submissions';

enableAutoUnmount(afterEach);
// Keep dialogs inline for jsdom. The trigger can be a slotted activator
// or a button next to the dialog. Both drive the same v-model.
const dialog = {
  props: ['modelValue'],
  emits: ['update:modelValue'],
  template: `<div>
    <slot name="activator" :props="{ onClick: () => $emit('update:modelValue', true) }" />
    <div v-if="modelValue"><slot /></div>
  </div>`,
};
const options = { global: { plugins: [vuetify], stubs: { VDialog: dialog } } };

const request = vi.fn<typeof fetch>();
const client = new ApiClient('/api', () => 'admin-token', request);
beforeEach(() => {
  setActivePinia(createPinia());
  request.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('copies credentials only on request and clears them on Done', async () => {
  const store = useSitesStore(client);
  const site = { name: 'North', contact: 'north@example.org', siteId: 'north', cognitoClientId: 'client' };
  request.mockResolvedValueOnce(Response.json({ ...site, clientSecret: 'once' }, { status: 201 }))
    .mockResolvedValueOnce(Response.json([site]));
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const form = mount(RegisterSite, options);
  const ui = within(form.element as HTMLElement);
  const click = (name: string) => fireEvent.click(ui.getByRole('button', { name }));
  await click('Register site');
  await fireEvent.update(ui.getByLabelText('Name'), site.name);
  await fireEvent.update(ui.getByLabelText('Contact email'), site.contact);
  await click('Create');
  await flushPromises();
  expect(store.sites).toEqual([site]);
  expect(writeText).not.toHaveBeenCalled();
  expect(form.findAll('input').map(input => input.element.value)).toEqual(['client', 'once']);
  expect(request.mock.calls[0]).toEqual(['/api/sites', {
    method: 'POST', headers: { authorization: 'Bearer admin-token', 'content-type': 'application/json' },
    body: JSON.stringify({ name: site.name, contact: site.contact }),
  }]);
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  await form.findAll('.mdi-content-copy')[0].trigger('click');
  await flushPromises();
  expect(form.findAllComponents(VTextField)[0].props('appendInnerIcon')).toBe('mdi-check');
  await vi.advanceTimersByTimeAsync(500);
  await form.get('.mdi-content-copy').trigger('click');
  await flushPromises();
  expect(writeText.mock.calls).toEqual([['client'], ['once']]);
  await vi.advanceTimersByTimeAsync(1000);
  // The earlier ID timer must not clear confirmation for the subsequent secret copy.
  expect(form.findAllComponents(VTextField)[1].props('appendInnerIcon')).toBe('mdi-check');
  await vi.advanceTimersByTimeAsync(500);
  expect(form.find('.mdi-check').exists()).toBe(false);
  writeText.mockRejectedValueOnce(new Error('clipboard denied'));
  await form.findAll('.mdi-content-copy')[1].trigger('click');
  await flushPromises();
  expect(form.find('.mdi-check').exists()).toBe(false);
  expect(form.findAll('input')[1].element.value).toBe('once');
  await click('Done');
  await click('Register site');
  expect(form.findAll('input').map(input => input.element.value)).toEqual(['', '']);
  expect(request).toHaveBeenCalledTimes(2);
});

it('approves a registration, disables the active site and deletes only after confirmation', async () => {
  const store = useSitesStore(client);
  const pending = { siteId: 's1', name: 'North', contact: 'north@example.org', status: 'pending' };
  const active = { ...pending, status: 'active', cognitoClientId: 'issued' };
  const disabled = { ...active, status: 'disabled' };
  request.mockResolvedValueOnce(Response.json([pending]))
    .mockResolvedValueOnce(Response.json(active)).mockResolvedValueOnce(Response.json([active]))
    .mockResolvedValueOnce(Response.json(disabled)).mockResolvedValueOnce(Response.json([disabled]))
    .mockResolvedValueOnce(new Response(null, { status: 204 })).mockResolvedValueOnce(Response.json([]));
  const page = mount(Sites, options);
  const click = async (name: string) => {
    await page.findAll('button').find(b => b.text() === name)!.trigger('click');
    await flushPromises();
  };
  await flushPromises();
  expect(page.text()).toContain('Pending registration requests');
  await click('Approve');
  expect(page.text()).not.toContain('Pending registration requests');
  expect(page.get('code').text()).toBe('issued');
  await click('Disable');
  expect(page.get('tbody').text()).toContain('disabled');
  await page.get('.mdi-delete').trigger('click');
  expect(page.get('strong').text()).toBe('North');
  await click('Cancel');
  expect(request).toHaveBeenCalledTimes(5);
  await page.get('.mdi-delete').trigger('click');
  await click('Delete');
  expect(store.sites).toEqual([]);
  expect(page.get('tbody').text()).not.toContain('North');
  expect(request.mock.calls.map(([url, init]) => [init?.method, url, init?.body])).toEqual([
    ['GET', '/api/sites', undefined], ['POST', '/api/sites/s1/approve', undefined],
    ['GET', '/api/sites', undefined], ['PATCH', '/api/sites/s1', '{"status":"disabled"}'],
    ['GET', '/api/sites', undefined], ['DELETE', '/api/sites/s1', undefined],
    ['GET', '/api/sites', undefined],
  ]);
});

const draft = { studyId: 'study-1', name: 'Incidence', status: 'draft', version: '1.0.0' };
const uploads = {
  strategus: { url: 'https://storage.test/spec' },
  renvLock: { url: 'https://storage.test/lock' },
};
const spec = new File(['{}'], 'strategus.json');
const lock = new File(['{}'], 'renv.lock');

it('uploads each selected file without API credentials before publishing and archiving', async () => {
  useStudiesStore(client);
  const upload = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', upload);
  const published = { ...draft, status: 'published' };
  const archived = { ...draft, status: 'archived' };
  request.mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json({ study: draft, uploads }, { status: 201 }))
    .mockResolvedValueOnce(Response.json([draft]))
    .mockResolvedValueOnce(Response.json(published)).mockResolvedValueOnce(Response.json([published]))
    .mockResolvedValueOnce(Response.json(archived)).mockResolvedValueOnce(Response.json([archived]));
  const page = mount(Studies, options);
  await flushPromises();
  const ui = within(page.element as HTMLElement);
  await fireEvent.click(ui.getByRole('button', { name: 'New study' }));
  const create = ui.getByRole('button', { name: 'Create draft' });
  await fireEvent.update(ui.getByLabelText('Name'), 'Incidence');
  const files = page.findAll('input[type=file]');
  async function select(index: number, selected: File[]) {
    Object.defineProperty(files[index].element, 'files', { value: selected, configurable: true });
    await files[index].trigger('change');
  }
  await select(0, [spec]);
  await select(1, []);
  expect(create.hasAttribute('disabled')).toBe(true);
  await select(1, [lock]);
  await fireEvent.click(create);
  await flushPromises();
  expect(upload.mock.calls).toEqual([
    [uploads.strategus.url, { method: 'PUT', body: spec }],
    [uploads.renvLock.url, { method: 'PUT', body: lock }],
  ]);
  expect(upload.mock.calls[0][1].body).toBe(spec);
  expect(upload.mock.calls[1][1].body).toBe(lock);
  expect(upload.mock.invocationCallOrder[1]).toBeLessThan(request.mock.invocationCallOrder[2]);
  for (const action of ['Publish', 'Archive']) {
    const button = page.get('tbody button');
    expect(button.text()).toBe(action);
    await button.trigger('click');
    await flushPromises();
  }
  expect(page.get('tbody').text()).toContain('archived');
  expect(page.find('tbody button').exists()).toBe(false);
  expect(request.mock.calls.map(([url, init]) => init?.method + ' ' + url)).toEqual([
    'GET /api/studies', 'POST /api/studies', 'GET /api/studies',
    'POST /api/studies/study-1/publish', 'GET /api/studies',
    'POST /api/studies/study-1/archive', 'GET /api/studies',
  ]);
});

it('stops the upload sequence when storage rejects the specification', async () => {
  const store = useStudiesStore(client);
  request.mockResolvedValueOnce(Response.json({ study: draft, uploads }));
  const upload = vi.fn().mockResolvedValueOnce(new Response(null, { status: 403 }));
  vi.stubGlobal('fetch', upload);
  await expect(store.createWithUploads({ ...draft, description: '' }, spec, lock))
    .rejects.toThrow('upload failed (403)');
  expect(upload.mock.calls).toEqual([[uploads.strategus.url, { method: 'PUT', body: spec }]]);
  expect(request).toHaveBeenCalledOnce();
  expect(store.studies).toEqual([]);
});

it('keeps rotated credentials out of site listings and scopes operator and history requests', async () => {
  const sites = useSitesStore(client);
  const submissions = useSubmissionsStore(client);
  const rotated = { siteId: 'north', cognitoClientId: 'new', clientSecret: 'temporary' };
  request.mockResolvedValueOnce(Response.json(rotated))
    .mockResolvedValueOnce(new Response(null, { status: 201 }))
    .mockResolvedValueOnce(Response.json([{ studyId: 'study', siteId: 'north', version: 2 }]));
  expect(await sites.rotateSecret('north')).toEqual(rotated);
  expect(sites.sites).toEqual([]);
  await sites.addOperator('north', { email: 'operator@example.org' });
  await submissions.fetchBySite('north');
  expect(submissions.items).toEqual([{ studyId: 'study', siteId: 'north', version: 2 }]);
  expect(request.mock.calls.map(([url, init]) => [init?.method, url, init?.body])).toEqual([
    ['POST', '/api/sites/north/rotate-secret', undefined],
    ['POST', '/api/sites/north/operators', '{"email":"operator@example.org"}'],
    ['GET', '/api/sites/north/submissions', undefined],
  ]);
});

it('clears loading state and surfaces status text if the backend returns an empty error', async () => {
  const store = useSitesStore(new ApiClient('/api', () => null, request));
  request.mockResolvedValueOnce(new Response(null, { status: 503, statusText: 'Unavailable' }));
  await expect(store.fetchAll()).rejects.toMatchObject({ status: 503, code: 'UNKNOWN', message: 'Unavailable' });
  expect(request.mock.calls[0][1]?.headers).toEqual({});
  expect(store.loading).toBe(false);
});
