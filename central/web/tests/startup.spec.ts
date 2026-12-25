import { expect, it, vi } from 'vitest';
import { createApp } from 'vue';
import { flushPromises } from '@vue/test-utils';

// Capture the real app solely to unmount it after the startup test.
vi.mock('vue', async importOriginal => {
  const vue = await importOriginal<typeof import('vue')>();
  return { ...vue, createApp: vi.fn(vue.createApp) };
});

it('boots the coordinator app on a protected URL and prompts for sign-in before fetching data', async () => {
  localStorage.clear();
  history.replaceState({}, '', '/studies');
  document.body.innerHTML = '<div id="app"></div>';
  const create = vi.mocked(createApp);
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  try {
    await import('../src/main');
    const { router } = await import('../src/router');
    await router.isReady();
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/login');
    expect(document.querySelector('#app button')?.textContent).toContain('Sign in with Cognito');
    expect(document.querySelector('#app table')).toBeNull();
    expect(request).not.toHaveBeenCalled();
  } finally {
    create.mock.results[0]?.value?.unmount();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  }
});
