import { afterAll, expect, it, vi } from 'vitest';
import { createApp } from 'vue';
import { flushPromises } from '@vue/test-utils';
import { router } from '../src/router';
import '../src/main';

// Set up the protected navigation before the entry point constructs its API client.
const request = vi.hoisted(() => {
  localStorage.clear();
  history.replaceState({}, '', '/studies');
  document.body.innerHTML = '<div id="app"></div>';
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  return fetch;
});

// Capture the real app solely to unmount it after the startup test.
vi.mock('vue', async importOriginal => {
  const vue = await importOriginal<typeof import('vue')>();
  return { ...vue, createApp: vi.fn(vue.createApp) };
});

afterAll(() => {
  vi.mocked(createApp).mock.results[0].value.unmount();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it('boots the coordinator app on a protected URL and prompts for sign-in before fetching data', async () => {
  await router.isReady();
  await flushPromises();
  expect(router.currentRoute.value.path).toBe('/login');
  expect(document.querySelector('#app button')?.textContent).toContain('Sign in with Cognito');
  expect(document.querySelector('#app table')).toBeNull();
  expect(request).not.toHaveBeenCalled();
});
