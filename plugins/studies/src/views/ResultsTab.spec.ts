import { describe, it, expect, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { ref } from 'vue';
import { createVuetify } from 'vuetify';

vi.mock('../data/results', () => ({
  listResults: vi.fn().mockResolvedValue([]),
  addResult: vi.fn(),
  deleteResult: vi.fn(),
  saveDownloadedResult: vi.fn(),
  formatSize: (n: number) => `${n} B`,
}));

vi.mock('../api/resultsApi', () => ({
  listBackendResults: vi.fn().mockResolvedValue([
    { id: 'r1', name: 'eunomia_strategus_demo_results', fileName: 'results.zip', fileSize: 10, createdAt: '2026-10-02T06:26:52Z' },
    { id: 'r2', name: '', fileName: 'legacy-run.zip', fileSize: 20, createdAt: '2026-10-01T06:26:52Z' },
  ]),
  downloadBackendResult: vi.fn(),
}));

import StudiesApp from '../StudiesApp.vue';
import { listResults } from '../data/results';
import ResultsTab from './ResultsTab.vue';

describe('ResultsTab', () => {
  it('labels backend results by their stored name, falling back to the file name', async () => {
    const wrapper = mount(ResultsTab, {
      global: {
        plugins: [createVuetify()],
        provide: { studiesOpenResult: ref(null) },
      },
    });
    await flushPromises();
    const text = wrapper.text();
    expect(text).toContain('eunomia strategus demo results');
    expect(text).toContain('legacy run');
  });

  it('offers an open button only for cached rows and returns to the selected Results section', async () => {
    vi.mocked(listResults).mockResolvedValueOnce([{ id: 'r1', name: 'cached.zip', size: 10, addedAt: 1 }]);
    const wrapper = mount(StudiesApp, {
      global: {
        plugins: [createVuetify()],
        provide: { studiesHostCtx: {} },
        stubs: { LocalTab: true, PluginEmbed: true },
      },
    });
    await flushPromises();
    await wrapper.findAll('.studies-sidebar button').find(button => button.text() === 'Results')!.trigger('click');
    const names = wrapper.findAll('tbody button.study-name');
    expect(names.map(button => button.text())).toEqual(['eunomia strategus demo results']);
    await names[0].trigger('click');
    const back = wrapper.get('button.studies-results-full__back');
    expect(back.text()).toBe('Results');
    await back.trigger('click');
    expect(wrapper.find('.studies-results-full').exists()).toBe(false);
    expect(wrapper.get('.studies-sidebar [aria-current="page"]').text()).toBe('Results');
    wrapper.unmount();
  });
});
