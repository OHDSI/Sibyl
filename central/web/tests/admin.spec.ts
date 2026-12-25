import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import NewStudy from '../src/components/NewStudyDialog.vue';
import Register from '../src/components/RegisterSiteDialog.vue';
import Studies from '../src/views/StudiesView.vue';
import Sites from '../src/views/SitesView.vue';
import Submissions from '../src/views/SubmissionsView.vue';
import { useSitesStore } from '../src/stores/sites';
import { useStudiesStore } from '../src/stores/studies';
import { useSubmissionsStore } from '../src/stores/submissions';

enableAutoUnmount(afterEach);
beforeEach(() => { setActivePinia(createPinia()); });
afterEach(() => { vi.restoreAllMocks(); });

// Keep the views and Pinia stores real. Render dialog content inline for jsdom.
const field = { props: ['modelValue'], template: '<input />' };
const upload = { ...field };
const slot = { template: '<div><slot /></div>' };
const options = { global: { stubs: {
  VTextField: field, VTextarea: { ...field }, VFileInput: upload,
  VBtn: { template: '<button><slot /></button>' },
  VTable: { template: '<table><slot /></table>' },
  VDialog: slot, VCard: slot, VCardTitle: slot, VCardText: slot, VCardActions: slot,
  VSpacer: true, VChip: slot, VAlert: slot,
} } };

it('requires both uploads and creates exactly one draft with the selected files', async () => {
  const create = vi.spyOn(useStudiesStore(), 'createWithUploads').mockResolvedValue(undefined as never);
  const view = mount(NewStudy, options);
  const button = view.get('button');
  const spec = new File(['{}'], 'strategus.json');
  const lock = new File(['{}'], 'renv.lock');
  const fields = view.findAllComponents(field);
  fields[0].vm.$emit('update:modelValue', 'Incidence');
  view.findAllComponents(upload)[0].vm.$emit('update:modelValue', [spec]);
  await flushPromises();
  expect(button.attributes('disabled')).toBeDefined();
  view.findAllComponents(upload)[1].vm.$emit('update:modelValue', lock);
  await flushPromises();
  await button.trigger('click');
  expect(create.mock.calls).toEqual([[{ name: 'Incidence', description: '', version: '1.0.0' }, spec, lock]]);
  expect(view.emitted('created')).toHaveLength(1);
});

it('publishes drafts and archives published studies by id', async () => {
  const store = useStudiesStore();
  vi.spyOn(store, 'fetchAll').mockResolvedValue();
  const publish = vi.spyOn(store, 'publish').mockResolvedValue(undefined as never);
  const archive = vi.spyOn(store, 'archive').mockResolvedValue(undefined as never);
  store.studies = [{ studyId: 'a', status: 'draft' }, { studyId: 'b', status: 'published' }] as typeof store.studies;
  const view = mount(Studies, options);
  await view.findAll('table button')[0].trigger('click');
  await view.findAll('table button')[1].trigger('click');
  expect(publish.mock.calls).toEqual([['a']]);
  expect(archive.mock.calls).toEqual([['b']]);
});

it('requires confirmation before removing a site', async () => {
  const store = useSitesStore();
  vi.spyOn(store, 'fetchAll').mockResolvedValue();
  const remove = vi.spyOn(store, 'remove').mockResolvedValue();
  const approve = vi.spyOn(store, 'approve').mockResolvedValue(undefined as never);
  const status = vi.spyOn(store, 'setStatus').mockResolvedValue(undefined as never);
  store.sites = [{ name: 'Clinic', siteId: 's', status: 'pending' }] as typeof store.sites;
  const view = mount(Sites, options);
  const click = (name: string) => view.findAll('button').find(b => b.text() === name)!.trigger('click');
  await click('Approve');
  expect(approve).toHaveBeenCalledWith('s');
  await click('Enable');
  expect(status).toHaveBeenCalledWith('s', 'active');
  await view.get('[icon="mdi-delete"]').trigger('click');
  await click('Cancel');
  expect(remove).not.toHaveBeenCalled();
  await view.get('[icon="mdi-delete"]').trigger('click');
  await click('Delete');
  expect(remove.mock.calls).toEqual([['s']]);
});

it('clears issued credentials after the operator closes registration', async () => {
  const store = useSitesStore();
  vi.spyOn(store, 'register').mockResolvedValue({ clientSecret: 'once', cognitoClientId: 'demo' } as Awaited<ReturnType<typeof store.register>>);
  const view = mount(Register, options);
  await view.get('button').trigger('click');
  await flushPromises();
  const values = () => view.findAllComponents(field).map(f => f.props('modelValue'));
  expect(values()).toContain('once');
  await view.get('button').trigger('click');
  expect(values()).toEqual(['', '']);
});

it('ignores empty queries and downloads each file of the selected submission', async () => {
  const store = useSubmissionsStore();
  const load = vi.spyOn(store, 'fetchByStudy').mockResolvedValue();
  const urls = vi.spyOn(store, 'downloadUrls').mockResolvedValue([{ filename: 'test.db', url: '/db' }]);
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  store.items = [{ studyId: 'a', siteId: 's', version: 3, files: [], status: 'complete', submittedAt: '2026-01-01', submittedBy: 'clinic' }];
  const view = mount(Submissions, options);
  await view.get('input').trigger('keyup.enter');
  expect(load).not.toHaveBeenCalled();
  view.getComponent(field).vm.$emit('update:modelValue', 'a');
  await view.get('input').trigger('keyup.enter');
  expect(load.mock.calls).toEqual([['a']]);
  await view.get('button').trigger('click');
  await flushPromises();
  expect(urls).toHaveBeenCalledWith('a__s__3');
  expect(open).toHaveBeenCalledWith('/db', '_blank');
});
