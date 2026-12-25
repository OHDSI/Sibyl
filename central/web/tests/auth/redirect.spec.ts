import { vuetify } from '../../src/plugins/vuetify';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { router } from '../../src/router';
import App from '../../src/App.vue';
import Callback from '../../src/views/CallbackView.vue';
import Login from '../../src/views/LoginView.vue';
import { handleCallback, getToken, storeTokens } from '../../src/auth/session';

vi.mock('../../src/auth/pkce', () => ({
  randomVerifier: () => 'test-verifier',
  challengeFromVerifier: async () => 'challenge',
  buildAuthorizeUrl: ({ state }: { state: string }) => '/authorize?state=' + state,
}));

enableAutoUnmount(afterEach);
const request = vi.fn();
const slot = { template: '<div><slot /></div>' };
const global = { plugins: [router, vuetify], stubs: {
  VApp: slot, VAppBar: slot, VAppBarTitle: slot, VMain: slot, VContainer: slot,
  VBtn: { template: '<button><slot /></button>' }, RouterView: true, VRow: slot, VCol: slot,
  VCard: slot, VProgressCircular: true, VAlert: slot,
} };
const callback = '?code=abc&state=expected';

beforeEach(async () => {
  localStorage.clear();
  request.mockReset();
  vi.stubGlobal('fetch', request);
  await router.push('/login');
});

afterEach(() => { vi.unstubAllGlobals(); });

function pendingLogin() {
  localStorage.setItem('central.web.pkce.state', 'expected');
  localStorage.setItem('central.web.pkce.verifier', 'verifier');
}

it('starts login with a pending state and single-use verifier', async () => {
  const assign = vi.fn();
  vi.stubGlobal('location', { assign });
  const view = mount(Login, { global });
  await view.get('button').trigger('click');
  await flushPromises();
  expect(assign).toHaveBeenCalledWith('/authorize?state=test-verifier');
  expect(localStorage.getItem('central.web.pkce.verifier')).toBe('test-verifier');
  expect(localStorage.getItem('central.web.pkce.state')).toBe('test-verifier');
});

it('exchanges only once even if the callback is reloaded before the response', async () => {
  pendingLogin();
  request.mockResolvedValue(Response.json({ access_token: 'token', id_token: 'id', expires_in: 600 }));
  await router.push('/callback' + callback);
  mount(Callback, { global });
  await expect(handleCallback(callback)).rejects.toThrow('state mismatch');
  await flushPromises();
  expect(request).toHaveBeenCalledOnce();
  expect(request.mock.calls[0][1].body.get('code_verifier')).toBe('verifier');
  expect(getToken()).toBe('token');
  expect(router.currentRoute.value.path).toBe('/sites');
});

it('rejects incomplete and mismatched callbacks before exchanging a code', async () => {
  pendingLogin();
  await expect(handleCallback('?state=expected')).rejects.toThrow('missing authorization code');
  await expect(handleCallback('?code=abc&state=wrong')).rejects.toThrow('state mismatch');
  localStorage.removeItem('central.web.pkce.verifier');
  await expect(handleCallback(callback)).rejects.toThrow('no pending sign-in');
  expect(request).not.toHaveBeenCalled();
});

it('shows an exchange failure without establishing a session', async () => {
  pendingLogin();
  request.mockResolvedValue(new Response('invalid_grant', { status: 400 }));
  await router.push('/callback' + callback);
  const view = mount(Callback, { global });
  await flushPromises();
  expect(view.text()).toContain('token exchange failed (400): invalid_grant');
  expect(getToken()).toBeNull();
  expect(router.currentRoute.value.path).toBe('/callback');
});

it('protects direct links and hides the admin menu again after logout', async () => {
  localStorage.setItem('central.web.tokens', '{');
  await router.push('/studies');
  expect(router.currentRoute.value.path).toBe('/login');
  storeTokens({ access_token: 'at', id_token: 'id', expires_in: 3600 });
  await router.push('/studies');
  const view = mount(App, { global });
  expect(view.text()).toContain('Submissions');
  await view.findAll('button').find(button => button.text() === 'Sign out')!.trigger('click');
  await flushPromises();
  expect(getToken()).toBeNull();
  expect(router.currentRoute.value.path).toBe('/login');
  expect(view.text()).not.toContain('Submissions');
});

it('shows a safe sign-in error for an exchange rejected without an Error object', async () => {
  pendingLogin();
  request.mockRejectedValueOnce('untrusted provider details');
  await router.push('/callback' + callback);
  const view = mount(Callback, { global });
  await flushPromises();
  expect(view.text()).toBe('sign-in failed');
  expect(getToken()).toBeNull();
  expect(router.currentRoute.value.path).toBe('/callback');
});
