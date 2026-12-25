import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render, screen } from '@testing-library/vue';
import { flushPromises } from '@vue/test-utils';
import { createVuetify } from 'vuetify';
import ExecutionView from '../src/views/ExecutionView.vue';
import DiscoveryView from '../src/views/DiscoveryView.vue';
import { useNetworkStore } from '../src/store/useNetworkStore';

const options = () => ({ global: { plugins: [createVuetify()] } });
const study = { studyId: 'trial', name: 'Trial', version: '1', status:'published' as const, description:'' };
const run = { studyId:'trial', id:'job', createdAt:'now', updatedAt:'now', revision:'rev', datasetId:'clinic', status:'completed' };
beforeEach(() => {
  setActivePinia(createPinia());
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('visualViewport', undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function click(name: string) {
  await fireEvent.click(screen.getByText(name).closest('button')!);
  await flushPromises();
}

it('keeps managed runs local until the reviewer explicitly approves and retries a failed submission', async () => {
  const store = useNetworkStore();
  store.studies = [study];
  store.capabilities = { mode:'prefect', datasets:[{ id:'clinic', name:'Clinic' }], discovery:false };
  store.runs = [run,{ ...run, id:'failed',status:'failed' },{ ...run, id:'active', status:'running' }];
  const refresh = vi.spyOn(store, 'refreshRuns').mockResolvedValue();
  const start = vi.spyOn(store,'startNetworkStudy').mockRejectedValue(Error('private'));
  const change = vi.spyOn(store,'changeRun').mockResolvedValue();
  const prepare = vi.spyOn(store,'prepareReturn').mockImplementation(async () => {
    store.review = {studyId:'trial',runId:'job',datasetId:'clinic',digest:'abcdef',payload:new Blob(['data'])};
  });
  const submit = vi.spyOn(store,'submitReviewed').mockRejectedValueOnce(Error('private')).mockResolvedValue({
    studyId:'trial', siteId:'local', version:4, status:'complete', files:[], submittedAt:'', submittedBy:'',
  });
  const revoke = vi.fn();
  vi.stubGlobal('URL',class extends URL {
    static createObjectURL() { return 'blob:local'; }
    static revokeObjectURL(url: string) { revoke(url); }
  });
  const download = vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(() => {});
  render(ExecutionView, options());
  await flushPromises();
  await click('Refresh runs');
  expect(refresh).toHaveBeenCalledTimes(2);
  await click('Start run');
  expect(start).toHaveBeenCalledWith(study,'clinic');
  expect(screen.getByText(/Could not start/)).toBeTruthy();
  await click('Cancel run');
  await click('Retry run');
  expect(change.mock.calls.map(([item, action]) => [item.id, action])).toEqual([['active','cancel'],['failed','retry']]);
  await click('Review results');
  expect(prepare).toHaveBeenCalledWith(study,run);
  const button = screen.getByRole<HTMLButtonElement>('button',{name:'Submit reviewed results'});
  expect(button.disabled).toBe(true);
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
  await click('Inspect database');
  vi.advanceTimersByTime(1000);
  expect(revoke).toHaveBeenCalledWith('blob:local');
  vi.useRealTimers();
  expect(download).toHaveBeenCalledOnce();
  expect(submit).not.toHaveBeenCalled();
  await fireEvent.click(screen.getByRole('checkbox', { name: /I reviewed the database/ }));
  await click('Submit reviewed results');
  expect(screen.getByText(/Retry to resume/)).toBeTruthy();
  await click('Submit reviewed results');
  expect(screen.getByText('Submitted version 4.')).toBeTruthy();
  expect(store.review).toBeUndefined();
});

it('offers manual packages and validates the selected archive without managed controls', async () => {
  const store = useNetworkStore();
  store.studies = [study];
  vi.spyOn(store,'studyPackage').mockRejectedValue(Error('download'));
  const validate = vi.spyOn(store,'prepareReturn').mockRejectedValue(Error('invalid'));
  render(ExecutionView, options());
  expect(screen.queryByText('Start run')).toBeNull();
  await click('Download study ZIP');
  expect(screen.getByText(/Could not prepare/)).toBeTruthy();
  const file = new File(['invalid'], 'invalid.zip');
  const input = screen.getByLabelText('Results ZIP');
  const open = vi.spyOn(input, 'click');
  await click('Choose results ZIP');
  expect(open).toHaveBeenCalledOnce();
  Object.defineProperty(input, 'files', { value:[file] });
  await fireEvent(input, new Event('change', {bubbles:true}));
  expect(screen.getByText(file.name)).toBeTruthy();
  await click('Validate ZIP');
  expect(validate).toHaveBeenCalledWith(study,file);
  expect(screen.getByText(/Check the study revision/)).toBeTruthy();
});

it('shows last poll and sanitized status and requires refresh after failed opt-out', async () => {
  const store = useNetworkStore();
  const schedule = {datasetId:'clinic',enabled:true,lastPoll:'2026-06-08',taskStatus:'failed',error:'Last poll failed.'};
  store.schedules = [schedule, {datasetId:'other',enabled:null}];
  const load = vi.spyOn(store,'loadDiscovery').mockResolvedValue();
  const toggle = vi.spyOn(store,'toggleDiscovery').mockRejectedValue(Error('private token'));
  render(DiscoveryView,options());
  await flushPromises();
  expect(screen.getByText(/Last poll 2026-06-08/)).toBeTruthy();
  await click('Disable polling');
  expect(toggle).toHaveBeenCalledWith(schedule);
  expect(screen.queryByText(/private token/)).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('button',{name:'Disable polling'}).disabled).toBe(true);
  await click('Refresh discovery');
  expect(load).toHaveBeenCalledTimes(2);
});
