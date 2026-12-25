import { expect, it, vi } from 'vitest';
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

const field = (name: string) => dialog().querySelector<HTMLInputElement>(`[data-test="${name}"] input`)!;
const action = (name: string) => dialog().querySelector<HTMLButtonElement>(`[data-test="${name}"]`)!;

it('loads environments, requires a selection and submits the typed run settings', async () => {
  const submitted = vi.fn();
  const spec = { x: 1 };
  await render(() => h(RunAnalysisDialog, { open: true, spec, onSubmitted: submitted }));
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
