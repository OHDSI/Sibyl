import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createVuetify } from 'vuetify';
import StudiesApp from '../src/StudiesApp.vue';
import { addResult, listResults } from '../src/data/results';

const remote = {
  id: 'run/42', name: 'Kidney_study', fileName: 'results.zip',
  fileSize: 2048, createdAt: '2025-01-01T00:00:00Z',
};
const endpoint = location.origin + '/strategus/results';
const download = 'button[aria-label="Download result"]';
const remove = 'button[aria-label="Delete result"]';

enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('localStorage', window.localStorage);
  localStorage.clear();
});
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function showResults(
  request = vi.fn().mockImplementation(async () => Response.json([remote])),
  expectedName = 'Kidney study',
) {
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('System', { import: vi.fn().mockResolvedValue({}) });
  const unmount = vi.fn().mockResolvedValue(undefined);
  const mountParcel = vi.fn(() => ({ mountPromise: Promise.resolve(), unmount }));
  const subscribe = vi.fn((_channel: string, _back: () => void) => vi.fn());
  const wrapper = mount(StudiesApp, {
    global: {
      plugins: [createVuetify()],
      provide: {
        studiesHostCtx: {
          uiFilesUrl: '/site/plugins/studies-plugin/',
          messageBus: { subscribe }, mountParcel,
        },
      },
      stubs: { LocalTab: true },
    },
  });
  await wrapper.findAll('nav button').find(button => button.text() === 'Results')!.trigger('click');
  await vi.waitFor(() => expect(wrapper.text()).toContain(expectedName));
  const input = wrapper.get('input[type=file]');
  async function choose(...files: File[]) {
    Object.defineProperty(input.element, 'files', { value: files, configurable: true });
    await input.trigger('change');
  }
  return { wrapper, choose, request, mountParcel, subscribe, unmount };
}

it('imports a local database, handles a cancelled picker and deletes only the imported row', async () => {
  const { wrapper, choose, request } = await showResults();
  const click = vi.spyOn(wrapper.get('input[type=file]').element as HTMLInputElement, 'click');
  await wrapper.findAll('button').find(button => button.text() === 'Import result')!.trigger('click');
  expect(click).toHaveBeenCalledOnce();
  await choose();
  expect(request).toHaveBeenCalledOnce();

  await choose(new File(['abc'], 'Local-analysis.db.gz'));
  await vi.waitFor(() => expect(wrapper.get('tbody :is(a, button.study-name)').text()).toBe('Local analysis'));
  const rows = wrapper.findAll('tbody tr');
  expect(rows).toHaveLength(2);
  expect(rows[0].text()).toContain('3 B');
  expect(rows[1].text()).toContain('2.0 KB');
  expect(rows[1].find(remove).exists()).toBe(false);
  await rows[0].get(remove).trigger('click');
  await vi.waitFor(() => expect(wrapper.text()).not.toContain('Local analysis'));
  expect(wrapper.get('tbody tr').text()).toContain('Kidney study');
  localStorage.clear();
  expect(await listResults()).toEqual([]);
});

it('retries a failed download, opens the cached id and returns to the same list via either Back action', async () => {
  const { wrapper, request, mountParcel, unmount, subscribe } = await showResults();
  request.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await wrapper.get(download).trigger('click');
  await vi.waitFor(() => expect(wrapper.text()).toContain('Failed to download result: 503'));
  expect(wrapper.find('tbody :is(a, button.study-name)').exists()).toBe(false);
  expect(await listResults()).toEqual([]);

  request.mockResolvedValueOnce(new Response(new Blob(['study data'])));
  await wrapper.get(download).trigger('click');
  await vi.waitFor(() => expect(wrapper.get('tbody :is(a, button.study-name)').text()).toBe('Kidney study'));
  expect(request).toHaveBeenCalledWith(endpoint + '/run%2F42/download', { headers: {} });
  expect(wrapper.text()).not.toContain('503');
  expect(wrapper.findAll('tbody tr')).toHaveLength(1);
  expect(wrapper.find(download).exists()).toBe(false);
  expect(wrapper.find(remove).exists()).toBe(false);
  expect(await listResults()).toEqual([expect.objectContaining({ id: remote.id, name: remote.name })]);

  await wrapper.get('tbody :is(a, button.study-name)').trigger('click');
  await flushPromises();
  expect(mountParcel).toHaveBeenCalledWith({}, expect.objectContaining({ embedded: true, openResultId: remote.id }));
  await wrapper.get('.studies-results-full__back').trigger('click');
  await flushPromises();
  expect(unmount).toHaveBeenCalledOnce();
  expect(wrapper.get('nav .is-active').text()).toBe('Results');
  await wrapper.get('tbody :is(a, button.study-name)').trigger('click');
  await flushPromises();
  expect(subscribe.mock.calls[0][0]).toBe('results-viewer:back');
  subscribe.mock.calls[0][1]();
  await flushPromises();
  expect(unmount).toHaveBeenCalledTimes(2);
  expect(wrapper.find('.studies-results-full').exists()).toBe(false);
  expect(request).toHaveBeenCalledTimes(4);
});

it('keeps local results usable during an outage and restores the backend list after a successful import', async () => {
  const saved = await addResult(new File(['data'], 'Previous-run.db'));
  const request = vi.fn().mockRejectedValueOnce(new Error('Site offline'))
    .mockResolvedValueOnce(Response.json([remote]));
  const { wrapper, mountParcel, choose } = await showResults(request, 'Previous run');
  expect(wrapper.text()).toContain('Site offline');
  await wrapper.get('tbody :is(a, button.study-name)').trigger('click');
  await flushPromises();
  expect(mountParcel).toHaveBeenCalledWith({}, expect.objectContaining({ openResultId: saved.id }));
  await wrapper.get('.studies-results-full__back').trigger('click');
  await choose(new File(['data'], 'Another-run.db'));
  await vi.waitFor(() => expect(wrapper.text()).toContain('Kidney study'));
  expect(wrapper.text()).not.toContain('Site offline');
  expect(wrapper.findAll('tbody :is(a, button.study-name)').map(link => link.text())).toEqual(['Another run', 'Previous run']);
});

it('keeps remote downloads available when local storage fails and recovers from import and deletion errors', async () => {
  const open = vi.spyOn(indexedDB, 'open');
  open.mockImplementationOnce(() => { throw new Error('Storage unavailable'); });
  const { wrapper, choose } = await showResults();
  expect(wrapper.text()).toContain('Storage unavailable');
  expect(wrapper.find(download).exists()).toBe(true);
  const file = new File(['data'], 'New-run.db');
  open.mockImplementationOnce(() => { throw new Error('Cannot import'); });
  await choose(file);
  await vi.waitFor(() => expect(wrapper.text()).toContain('Cannot import'));
  expect(wrapper.find(remove).exists()).toBe(false);
  await choose(file);
  await vi.waitFor(() => expect(wrapper.get('tbody :is(a, button.study-name)').text()).toBe('New run'));
  expect(wrapper.text()).not.toContain('Cannot import');

  open.mockImplementationOnce(() => { throw new Error('Cannot delete'); });
  await wrapper.get(remove).trigger('click');
  await vi.waitFor(() => expect(wrapper.text()).toContain('Cannot delete'));
  expect(wrapper.get('tbody :is(a, button.study-name)').text()).toBe('New run');
  await wrapper.get(remove).trigger('click');
  await vi.waitFor(() => expect(wrapper.find(remove).exists()).toBe(false));
  expect(wrapper.text()).not.toContain('Cannot delete');
  expect(wrapper.get('tbody tr').text()).toContain('Kidney study');
});

it('registers an offline study, verifies returned results once and uploads only after explicit review', async () => {
  const { webcrypto, createHash } = await import('node:crypto');
  vi.stubGlobal('crypto', webcrypto);
  const { exportStudy } = await import('../../../packages/study-package/src/index.ts');
  const { writeZip } = await import('../../../packages/study-package/src/zip.ts');
  const { wrapper, choose, request } = await showResults();
  const spec = {
    sharedResources: [{cohortDefinitions:[{cohortId:1,cohortDefinition:'{"ConceptSets":[]}'}]}],
    moduleSpecifications: [{module:'CohortGeneratorModule',settings:{}}],
  };
  const { manifest, blob } = await exportStudy('test','Offline study',spec,'{"R":{"Version":"4.4"}}');
  const { studyId, revision, specificationSha256 } = manifest;
  const identity = {studyId, revision, specificationSha256, runId:'sample', method:'manual'};
  const bytes = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
  const files = new Map([
    ['execution.json', bytes({...identity, datasetId:'local', environmentSha256:manifest.files[manifest.environment],
      modules:[{name:'CohortGeneratorModule',status:'completed'}]})],
    ['validation.json', bytes({valid:true,status:'passed'})],
    ['results/tables/summary.csv', new TextEncoder().encode('count\n45\n')],
  ]);
  const hashes = Object.fromEntries(Array.from(files, ([name, data]) => [name,createHash('sha256').update(data).digest('hex')]));
  const resultFile = async (revision: string) => {
    files.set('manifest.json', bytes({...identity,revision,schemaVersion:'1.0',status:'completed',files:hashes}));
    return new File([await writeZip(files).arrayBuffer()], 'results.zip');
  };
  const result = await resultFile(revision);
  await choose(result);
  await vi.waitFor(() => expect(wrapper.text()).toContain('Register the original'));
  const input = wrapper.get('[aria-label="Register study package"]');
  Object.defineProperty(input.element, 'files', {value:[new File([await blob.arrayBuffer()], 'study.zip')]});
  await input.trigger('change');
  await vi.waitFor(() => expect(wrapper.text()).toContain('Registered Offline study'));
  await choose(await resultFile('wrong'));
  await vi.waitFor(() => expect(wrapper.text()).toContain('different study revision'));
  await choose(result);
  await vi.waitFor(() => expect(wrapper.text()).toContain('Revision matched'));
  await choose(result);
  await vi.waitFor(() => expect(wrapper.text()).toContain('Run already imported'));
  expect(await listResults()).toHaveLength(1);
  expect(request.mock.calls.flat().join(' ')).not.toContain('/plugins/execution-api/execution/results/import');
  const send = wrapper.findAll('button').find(b => b.text() === 'Send verified result to this site')!;
  request.mockResolvedValueOnce(new Response(null,{status:503})).mockResolvedValueOnce(Response.json({id:'site-run'}));
  await send.trigger('click');
  await vi.waitFor(() => expect(wrapper.text()).toContain('503'));
  await send.trigger('click');
  await vi.waitFor(() => expect(wrapper.text()).toContain('Imported as run site-run'));
});

it('imports a verified study as a fresh copy and opens only the newly returned row', async () => {
  const { webcrypto } = await import('node:crypto');
  vi.stubGlobal('crypto', webcrypto);
  const { exportStudy } = await import('../../../packages/study-package/src/index.ts');
  const LocalTab = (await import('../src/views/LocalTab.vue')).default;
  const spec = {
    sharedResources:[{cohortDefinitions:[{cohortId:1,cohortDefinition:'{"ConceptSets":[]}'}]}],
    moduleSpecifications:[{module:'CohortGeneratorModule',settings:{}}],
  };
  const archive = await exportStudy('source','Example',spec,'{"R":{"Version":"4.4"}}');
  const file = new File([await archive.blob.arrayBuffer()], 'study.zip');
  const send = vi.fn();
  const fetch = vi.fn().mockImplementation(async () => Response.json({data:{}}));
  vi.stubGlobal('fetch', fetch);
  const wrapper = mount(LocalTab, {
    global:{plugins:[createVuetify()],provide:{studiesHostCtx:{messageBus:{send}}}},
  });
  await flushPromises();
  const input = wrapper.get('[aria-label="Import a study copy"]');
  Object.defineProperty(input.element,'files',{value:[file]});
  fetch.mockResolvedValueOnce(Response.json({data:{createNotebookAnalysisDefinition:null}}));
  await input.trigger('change');
  await vi.waitFor(() => expect(wrapper.text()).toContain('Import was not confirmed'));
  expect(send).not.toHaveBeenCalled();
  fetch.mockResolvedValueOnce(Response.json({data:{createNotebookAnalysisDefinition:{notebookAnalysisDefinition:{rowId:'copy'}}}}));
  await input.trigger('change');
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith('navigation:request',{path:'/plugins/strategus-plugin/?study=copy'}));
  expect(JSON.parse(fetch.mock.lastCall![1].body).variables).toEqual({name:'Example',spec});
});
