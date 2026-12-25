import { beforeEach, expect, it, vi } from 'vitest';
import { h } from 'vue';
import { choose, clickAction, dialog, inputValue, render, store } from './panelFixture';
import RunAnalysisDialog from '../src/components/RunAnalysisDialog.vue';
import SubmitToNetworkDialog from '../src/components/SubmitToNetworkDialog.vue';
import { publishStudy } from '../src/api/networkClient';

const { listEnvs, execute } = vi.hoisted(() => ({
  listEnvs: vi.fn().mockResolvedValue([{ envName: 'study1', path: '/e/study1' }]),
  execute: vi.fn().mockResolvedValue('run42'),
}));

vi.mock('../src/api/hadesClient', () => ({
  defaultBase: () => 'http://x',
  HadesClient: class { listEnvs = listEnvs; execute = execute; },
}));
vi.mock('../src/api/networkClient', () => ({ publishStudy: vi.fn() }));

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, {status: 404})));
});

const field = (name: string) => dialog().querySelector<HTMLInputElement>(`[data-test="${name}"] input`)!;
const action = (name: string) => dialog().querySelector<HTMLButtonElement>(`[data-test="${name}"]`)!;

it('loads environments, requires a selection and submits the typed run settings', async () => {
  const submitted = vi.fn();
  const spec = { x: 1 };
  await render(() => h(RunAnalysisDialog, { open: true, spec, onSubmitted: submitted }));
  await vi.waitFor(() => expect(field('cdm')).toBeTruthy());
  await inputValue(field('cdm'), 'cdm');
  expect(action('run').disabled).toBe(true);
  await choose(dialog(), 0, 'study1');
  await inputValue(field('name'), 'First run');
  await clickAction(dialog(), 'Run');
  expect(execute).toHaveBeenCalledWith({ spec, cdmSchema: 'cdm', envName: 'study1', name: 'First run' });
  expect(submitted).toHaveBeenCalledWith('run42');
});

it('does not load environments while closed', async () => {
  listEnvs.mockClear();
  await render(() => h(RunAnalysisDialog, { open: false, spec: {} }));
  expect(listEnvs).not.toHaveBeenCalled();
});

it('allows cancelling after an environment lookup error without running the study', async () => {
  const close = vi.fn();
  listEnvs.mockRejectedValueOnce(new Error('No environments available'));
  execute.mockClear();
  await render(() => h(RunAnalysisDialog, { open: true, spec: {}, onClose: close }));
  await vi.waitFor(() => expect(dialog().textContent).toContain('No environments available'));
  expect(action('run').disabled).toBe(true);
  await clickAction(dialog(), 'Cancel');
  expect(close).toHaveBeenCalledOnce();
  expect(execute).not.toHaveBeenCalled();
});

it('preserves multiline submission data through a failed publish and retry', async () => {
  store.studyName = 'Safety study';
  store.description = 'First line\nSecond line';
  const submitted = vi.fn();
  vi.mocked(publishStudy).mockRejectedValueOnce(new Error('Unavailable'));
  await render(() => h(SubmitToNetworkDialog, { open: true, onSubmitted: submitted }));
  expect(field('name').value).toBe('Safety study');
  expect(field('version').value).toBe('1.0.0');
  expect(action('submit').disabled).toBe(true);
  await inputValue(field('name'), 'Network study');
  await inputValue(field('version'), '1.0.1');
  const description = dialog().querySelector<HTMLTextAreaElement>('[data-test=description] textarea')!;
  expect(description.value).toBe(store.description);
  await inputValue(description, 'Updated\nDescription');
  const lock = dialog().querySelector<HTMLTextAreaElement>('[data-test=renv-lock] textarea')!;
  const contents = '{\n  "Packages": {}\n}';
  await inputValue(lock, contents);
  await clickAction(dialog(), 'Submit');
  expect(dialog().textContent).toContain('Unavailable');
  expect(lock.value).toBe(contents);
  expect(submitted).not.toHaveBeenCalled();
  await clickAction(dialog(), 'Submit');
  expect(publishStudy).toHaveBeenLastCalledWith(expect.objectContaining({
    name: 'Network study', version: '1.0.1', description: 'Updated\nDescription', renvLock: contents,
  }));
  expect(submitted).toHaveBeenCalledOnce();
});

it('offers manual instructions when the site is offline, with no fallback to server execution', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Offline')));
  listEnvs.mockClear();
  await render(() => h(RunAnalysisDialog, { open: true, spec: {} }));
  await vi.waitFor(() => expect(dialog().textContent).toContain('Offline'));
  expect(dialog().textContent).toContain('sibyl-runner run');
  await choose(dialog(), 0, 'RStudio');
  expect(dialog().textContent).toContain('SibylRunner::runStudy');
  await choose(dialog(), 0, 'Docker');
  expect(dialog().textContent).toContain('docker run');
  await clickAction(dialog(), 'Download study.zip');
  await vi.waitFor(() => expect(dialog().textContent).toContain('Missing analysis specification'));
  expect(listEnvs).not.toHaveBeenCalled();
});

it('saves before launching a managed run and reuses the request key after an uncertain response', async () => {
  const { webcrypto } = await import('node:crypto');
  vi.stubGlobal('crypto', webcrypto);
  const { useStudiesStore } = await import('../src/store/useStudiesStore');
  const studies = useStudiesStore();
  studies.currentRowId = 'study-id';
  const save = vi.spyOn(studies,'saveIfChanged').mockResolvedValue(false);
  const submitted = vi.fn();
  const request = vi.fn().mockResolvedValueOnce(Response.json({
    mode:'prefect', datasets:[{id:'local',name:'Clinic'}],
  })).mockResolvedValueOnce(new Response(null,{status:503})).mockResolvedValueOnce(Response.json({id:'job'}));
  vi.stubGlobal('fetch', request);
  await render(() => h(RunAnalysisDialog,{open:true,spec:{example:true},onSubmitted:submitted}));
  await vi.waitFor(() => expect(dialog().textContent).toContain('site dataset'));
  await choose(dialog(),0,'Clinic');
  await clickAction(dialog(),'Run');
  await vi.waitFor(() => expect(dialog().textContent).toContain('503'));
  await clickAction(dialog(),'Run');
  await vi.waitFor(() => expect(submitted).toHaveBeenCalledWith('job'));
  expect(save).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1][1].body).toEqual(request.mock.calls[2][1].body);
  expect(JSON.parse(request.mock.calls[1][1].body)).toMatchObject({studyId:'study-id',datasetId:'local',spec:{example:true}});
});
