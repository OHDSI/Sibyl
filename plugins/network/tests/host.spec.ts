import { afterEach, expect, it, vi } from 'vitest';
import { hostProps } from '../../../scripts/plugin-host';
import { bootstrap, mount, unmount } from '../src/main';
import { getAuthToken } from '../src/api/authToken';

afterEach(() => {
  vi.unstubAllGlobals();
  document.querySelector('#network-plugin-styles')?.remove();
});

it('shares the pending stylesheet and releases the host mount on exit', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('visualViewport', undefined);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }));
  const host = hostProps('network-plugin');
  const props = { ...host.props, section: 'configuration' as const };
  const first = bootstrap(props);
  const second = bootstrap(props);
  const styles = document.querySelectorAll<HTMLLinkElement>('#network-plugin-styles');
  expect(styles).toHaveLength(1);
  expect(styles[0].getAttribute('href')).toBe('/assets/network-plugin/style.css');
  styles[0].dispatchEvent(new Event('load'));
  await Promise.all([first, second]);
  await bootstrap(props);
  await mount(props);
  try {
    expect(props.domElement.textContent).toContain('Register this site');
    props.authContext.token = 'rotated';
    expect(getAuthToken()).toBe('rotated');
  } finally {
    await unmount(props);
    props.domElement.remove();
  }
  expect(props.domElement.textContent).toBe('');
});

it('continues bootstrap after a missing stylesheet', async () => {
  const { props } = hostProps('network-plugin');
  const boot = bootstrap({ ...props, uiFilesUrl: '' });
  const style = document.querySelector<HTMLLinkElement>('#network-plugin-styles')!;
  expect(style.href).toBe(location.origin + '/plugins/network-plugin/style.css');
  style.dispatchEvent(new Event('error'));
  await boot;
  props.domElement.remove();
});
