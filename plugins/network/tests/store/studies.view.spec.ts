import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import { createVuetify } from 'vuetify';
import { VFileInput } from 'vuetify/components';
import NetworkApp from '../../src/NetworkApp.vue';
import { ApiClient } from '../../src/api/client';

beforeEach(() => {
  setActivePinia(createPinia());
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('NetworkApp', () => {
  it('shares loading and retry across both study actions and keeps history available', async () => {
    const request = vi.spyOn(ApiClient.prototype, 'get')
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce([]);
    render(NetworkApp, { global: { plugins: [createVuetify({ components: { VFileInput } })] } });
    expect(screen.getByRole('progressbar', { name: 'Loading studies' })).toBeTruthy();
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.getByText('My submissions')).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(1);
    await fireEvent.click(retry);
    expect(await screen.findByText('Submit results')).toBeTruthy();
    expect(screen.getByText('Studies to execute')).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('lists published studies', async () => {
    vi.spyOn(ApiClient.prototype, 'get').mockResolvedValue([
      { studyId: 's1', name: 'Beta', description: '', version: '1.0.0', status: 'published' },
    ]);
    render(NetworkApp, { global: { plugins: [createVuetify({ components: { VFileInput } })] } });
    expect(await screen.findByText('Beta')).toBeTruthy();
  });
});
