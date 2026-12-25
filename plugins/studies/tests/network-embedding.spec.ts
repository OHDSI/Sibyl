import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createVuetify } from 'vuetify';
import StudiesApp from '../src/StudiesApp.vue';
import { CONFIG_EVENT, readHostConfig } from '../src/config';

function enableNetwork(enabled: boolean) {
  window.__studiesPluginConfig = { networkEnabled: enabled };
  window.dispatchEvent(new Event(CONFIG_EVENT));
}

function setup(mountPromise = Promise.resolve()) {
  const lifecycles = { mount: vi.fn(), unmount: vi.fn() };
  const load = vi.fn().mockResolvedValue(lifecycles);
  vi.stubGlobal('System', { import: load });
  const unmount = vi.fn().mockResolvedValue(undefined);
  const mountParcel = vi.fn((_module: unknown, _props: Record<string, unknown>) => ({ mountPromise, unmount }));
  const unsubscribe = vi.fn();
  const host = {
    authContext: { token: 'initial' },
    uiFilesUrl: '/site/plugins/studies-plugin/',
    messageBus: { subscribe: vi.fn(() => unsubscribe) },
    mountParcel,
  };
  const wrapper = mount(StudiesApp, {
    global: {
      plugins: [createVuetify()],
      provide: { studiesHostCtx: host },
      stubs: { LocalTab: true, ResultsTab: true },
    },
  });
  async function navigate(label: string) {
    const item = wrapper.findAll('nav button').find(b => b.text() === label);
    if (!item) throw new Error('Missing section ' + label);
    await item.trigger('click');
    await flushPromises();
  }
  return { wrapper, navigate, host, lifecycles, load, unmount, unsubscribe };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete window.__studiesPluginConfig;
  readHostConfig();
});

describe('Studies embedded network sections', () => {
  it('loads lazily under the host prefix, keeps the parcel alive and reads refreshed credentials', async () => {
    const { wrapper, navigate, host, lifecycles, load, unmount, unsubscribe } = setup();
    expect(wrapper.text()).not.toContain('Network');
    enableNetwork(true);
    await flushPromises();
    expect(load).not.toHaveBeenCalled();
    await navigate('Network');
    expect(load).toHaveBeenCalledWith('/site/plugins/network-plugin/index.system.js');
    expect(host.mountParcel).toHaveBeenCalledWith(lifecycles, expect.objectContaining({
      section: 'main', uiFilesUrl: '/site/plugins/network-plugin/', messageBus: host.messageBus,
    }));
    const { getToken } = host.mountParcel.mock.calls[0][1];
    host.authContext.token = 'refreshed';
    expect(await (getToken as () => Promise<string>)()).toBe('refreshed');
    await navigate('Overview');
    await navigate('Network');
    expect(host.mountParcel).toHaveBeenCalledTimes(1);
    expect(unmount).not.toHaveBeenCalled();
    wrapper.unmount();
    await flushPromises();
    expect(unmount).toHaveBeenCalledTimes(1);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('returns to Overview when the host disables Configuration during a pending mount', async () => {
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    enableNetwork(true);
    const { wrapper, navigate, host, unmount } = setup(pending);
    await navigate('Configuration');
    expect(host.mountParcel.mock.calls[0][1].section).toBe('configuration');
    enableNetwork(false);
    await flushPromises();
    expect(wrapper.get('nav .is-active').text()).toBe('Overview');
    expect(wrapper.text()).not.toContain('Configuration');
    expect(unmount).not.toHaveBeenCalled();
    finish();
    await flushPromises();
    expect(unmount).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('shows a failed import without mounting a broken parcel', async () => {
    enableNetwork(true);
    const { wrapper, navigate, load, host } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    load.mockRejectedValueOnce(new Error('Bundle unavailable'));
    await navigate('Network');
    expect(wrapper.text()).toContain('Bundle unavailable');
    expect(host.mountParcel).not.toHaveBeenCalled();
    await navigate('Overview');
    expect(wrapper.get('nav .is-active').text()).toBe('Overview');
    wrapper.unmount();
  });

  it('skips a stale import when the network is disabled and re-enabled', async () => {
    enableNetwork(true);
    const { wrapper, navigate, load, lifecycles, host, unmount } = setup();
    let finish!: (value: unknown) => void;
    load.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await navigate('Network');
    expect(load).toHaveBeenCalledOnce();
    expect(host.mountParcel).not.toHaveBeenCalled();

    enableNetwork(false);
    await flushPromises();
    enableNetwork(true);
    await flushPromises();
    await navigate('Network');
    expect(host.mountParcel).toHaveBeenCalledOnce();
    expect(host.mountParcel.mock.calls[0][1].section).toBe('main');
    finish(lifecycles);
    await flushPromises();
    expect(host.mountParcel).toHaveBeenCalledOnce();
    expect(wrapper.get('nav .is-active').text()).toBe('Network');
    expect(unmount).not.toHaveBeenCalled();
    wrapper.unmount();
    await flushPromises();
    expect(unmount).toHaveBeenCalledOnce();
  });

  it('can remount after a rejected parcel mount and only unmounts a successful parcel', async () => {
    enableNetwork(true);
    const { wrapper, navigate, host, unmount } = setup();
    const failedUnmount = vi.fn();
    host.mountParcel.mockImplementationOnce(() => ({
      mountPromise: Promise.reject(new Error('Network startup failed')), unmount: failedUnmount,
    }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await navigate('Network');
    expect(wrapper.text()).toContain('Network startup failed');
    enableNetwork(false);
    await flushPromises();
    expect(wrapper.get('nav .is-active').text()).toBe('Overview');
    enableNetwork(true);
    await flushPromises();
    await navigate('Network');
    expect(host.mountParcel).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).not.toContain('Network startup failed');
    wrapper.unmount();
    await flushPromises();
    expect(failedUnmount).not.toHaveBeenCalled();
    expect(unmount).toHaveBeenCalledOnce();
  });
});
