import { afterEach, expect, it, vi } from 'vitest';
import { hostProps } from '../../../scripts/plugin-host';
import { bootstrap, mount, unmount } from '../src/main';


afterEach(() => {
  vi.unstubAllGlobals();
  document.querySelector('#strategus-plugin-styles')?.remove();
});

it('shares the pending stylesheet and releases the host mount on exit', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('visualViewport', undefined);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }));
  const host = hostProps('strategus-plugin');
  const props = { ...host.props, section: 'configuration' as const };
  const first = bootstrap(props);
  const second = bootstrap(props);
  const styles = document.querySelectorAll<HTMLLinkElement>('#strategus-plugin-styles');
  expect(styles).toHaveLength(1);
  expect(styles[0].getAttribute('href')).toBe('/assets/strategus-plugin/style.css');
  styles[0].dispatchEvent(new Event('load'));
  await Promise.all([first, second]);
  await bootstrap(props);
  await mount(props);
  try {
    expect(host.messages).toEqual([['navigation:request', { path: '/plugins/studies-plugin/' }]]);
    expect(props.domElement.querySelector('.sidebar-nav')).toBeTruthy();
  } finally {
    await unmount(props);
    props.domElement.remove();
  }
  expect(props.domElement.textContent).toBe('');
});

it('continues bootstrap after a missing stylesheet', async () => {
  const { props } = hostProps('strategus-plugin');
  const boot = bootstrap({ ...props, uiFilesUrl: '' });
  const style = document.querySelector<HTMLLinkElement>('#strategus-plugin-styles')!;
  expect(style.href).toBe(location.origin + '/plugins/strategus-plugin/style.css');
  style.dispatchEvent(new Event('error'));
  await boot;
  props.domElement.remove();
});
