import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { hostProps } from '../../../scripts/plugin-host';
import { bootstrap, mount, unmount } from '../src/main';
vi.mock('../src/views/NotebookListView.vue', () => ({ default: { template: '<p>Notebooks</p>' } }));
vi.mock('../src/views/NotebookEditorView.vue', () => ({ default: { template: '<p>Editor</p>' } }));

// Keep stylesheet loading under test control instead of fetching from localhost.
beforeEach(() => {
  vi.spyOn(HTMLLinkElement.prototype, 'rel', 'set').mockImplementation(() => {})
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.querySelector('#notebook-plugin-styles')?.remove();
});

it('shares the pending stylesheet and releases the host mount on exit', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('visualViewport', undefined);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }));
  const host = hostProps('notebook-plugin');
  const props = { ...host.props, section: 'configuration' as const };
  const first = bootstrap(props);
  const second = bootstrap(props);
  const styles = document.querySelectorAll<HTMLLinkElement>('#notebook-plugin-styles');
  expect(styles).toHaveLength(1);
  expect(styles[0].getAttribute('href')).toBe('/assets/notebook-plugin/style.css');
  styles[0].dispatchEvent(new Event('load'));
  await Promise.all([first, second]);
  await bootstrap(props);
  await mount(props);
  try {
    expect(host.messages).toEqual([['navigation:request', { path: '/plugins/studies-plugin/' }]]);
  } finally {
    await unmount(props);
    props.domElement.remove();
  }
  expect(props.domElement.textContent).toBe('');
});

it('continues bootstrap after a missing stylesheet', async () => {
  const { props } = hostProps('notebook-plugin');
  const boot = bootstrap({ ...props, uiFilesUrl: '' });
  const style = document.querySelector<HTMLLinkElement>('#notebook-plugin-styles')!;
  expect(style.href).toBe(location.origin + '/src/style.css');
  style.dispatchEvent(new Event('error'));
  await boot;
  props.domElement.remove();
});
