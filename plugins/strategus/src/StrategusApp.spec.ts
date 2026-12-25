import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import type { App } from 'vue';
import { createVuetify } from 'vuetify';
import { createPinia, setActivePinia } from 'pinia';

const request = vi.fn();
vi.mock('./api/graphqlClient', () => ({
  GraphqlClient: class { request = request; },
  defaultGraphqlEndpoint: () => 'http://g/graphql',
}));
// The layout, picker and panels are not under test; stubs keep jsdom light.
vi.mock('./components/StrategusLayout.vue', () => ({
  default: { setup: (_: unknown, { slots }: { slots: { default?: () => never } }) => () => h('div', slots.default?.()) },
}));
vi.mock('./components/StudyTypePicker.vue', () => ({
  default: {
    props: ['modelValue'],
    setup: (p: { modelValue: boolean }) => () => h('i', { class: 'picker', 'data-open': String(p.modelValue) }),
  },
}));
vi.mock('./views/DesignPanel.vue', () => ({ default: { render: () => h('b') } }));

import StrategusApp from './StrategusApp.vue';
import { useStudiesStore } from './store/useStudiesStore';
import { useStrategusStore } from './store/useStrategusStore';
import { serializeSpec } from './services/SpecSerializer';

const BASE = '#/plugins/strategus-plugin/';
let spec: unknown;
const row = (rowId: string, over: Record<string, unknown> = {}) => ({
  rowId, name: `Study ${rowId}`, description: '', spec, deletedAt: null, ...over,
});
const nodes = (...n: unknown[]) => ({ allNotebookAnalysisDefinitions: { nodes: n } });
const tick = () => new Promise((r) => setTimeout(r, 0));

let app: App | null = null;
let root: HTMLElement | null = null;
const send = vi.fn();
let replaceSpy: ReturnType<typeof vi.fn>;
let origReplaceState: typeof history.replaceState;
let origPushState: typeof history.pushState;

function setHash(hash: string) {
  history.replaceState(history.state, '', hash);
}
function mount() {
  root = document.createElement('div');
  document.body.appendChild(root);
  app = createApp(StrategusApp as never, { authContext: null, messageBus: { send } });
  app.use(getPinia());
  app.use(createVuetify());
  app.mount(root);
}
let pinia: ReturnType<typeof createPinia>;
const getPinia = () => pinia;
function fire() {
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
}
const fetchedIds = () => request.mock.calls.filter((c) => String(c[0]).includes('condition')).map((c) => c[1].id);

beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  request.mockReset();
  send.mockReset();
  spec = serializeSpec(useStrategusStore() as never);
  origReplaceState = history.replaceState.bind(history);
  origPushState = history.pushState.bind(history);
  origReplaceState(null, '', location.hash); // drop a previous test's history.state
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

// Starting URL is set before the single-spa model is installed, as in the host.
function installSingleSpaModel() {
  replaceSpy = vi.fn();
  history.replaceState = (state: unknown, title: string, url?: string | URL | null) => {
    const before = location.href;
    origReplaceState(state, title, url);
    replaceSpy(url);
    if (location.href !== before) window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
  };
}

afterEach(() => {
  app?.unmount();
  app = null;
  root?.remove();
  history.replaceState = origReplaceState;
  history.pushState = origPushState;
  vi.restoreAllMocks();
});

describe('StrategusApp follows the URL', () => {
  it('opens the study a hashchange + popstate names, with one fetch', async () => {
    setHash(`${BASE}?study=A`);
    installSingleSpaModel();
    request.mockResolvedValueOnce(nodes(row('A'))).mockResolvedValueOnce(nodes(row('B')));
    mount();
    await tick();
    setHash(`${BASE}?study=B`);
    replaceSpy.mockClear();
    fire();
    await tick();
    expect(fetchedIds()).toEqual(['A', 'B']);
    expect(useStudiesStore().currentRowId).toBe('B');
  });

  it('opens B on an in-plugin pushState + popstate', async () => {
    setHash(`${BASE}?study=A`);
    request.mockResolvedValueOnce(nodes(row('A'))).mockResolvedValueOnce(nodes(row('B')));
    mount();
    await tick();
    history.pushState(null, '', `${BASE}?study=B`);
    window.dispatchEvent(new PopStateEvent('popstate'));
    await tick();
    expect(useStudiesStore().currentRowId).toBe('B');
  });

  it('opens B when the path has no trailing slash', async () => {
    setHash(`${BASE}?study=A`);
    request.mockResolvedValueOnce(nodes(row('A'))).mockResolvedValueOnce(nodes(row('B')));
    mount();
    await tick();
    setHash('#/plugins/strategus-plugin?study=B');
    fire();
    await tick();
    expect(useStudiesStore().currentRowId).toBe('B');
  });

  it('ignores the id already open, ?new after mount, and another plugin path', async () => {
    setHash(`${BASE}?study=A`);
    request.mockResolvedValueOnce(nodes(row('A')));
    mount();
    await tick();
    fire();
    setHash(`${BASE}?new=1`);
    fire();
    setHash('#/plugins/other-plugin/?study=B');
    fire();
    await tick();
    expect(fetchedIds()).toEqual(['A']);
  });

  it('keeps A and puts ?study=A back when the switch fails, without reloading A', async () => {
    setHash(`${BASE}?study=A`);
    installSingleSpaModel();
    request.mockResolvedValueOnce(nodes(row('A'))).mockResolvedValueOnce(nodes());
    mount();
    await tick();
    const len = history.length;
    setHash(`${BASE}?study=B`);
    replaceSpy.mockClear();
    fire();
    await tick();
    expect(fetchedIds()).toEqual(['A', 'B']);
    expect(replaceSpy).toHaveBeenCalledWith(`${BASE}?study=A`);
    expect(location.hash).toBe(`${BASE}?study=A`);
    expect(console.error).toHaveBeenCalled();
    expect(useStudiesStore().currentRowId).toBe('A');
    expect(history.length).toBe(len);
  });

  it('does not write the URL when the load fails after the user left the plugin', async () => {
    setHash(`${BASE}?study=A`);
    installSingleSpaModel();
    let fail!: (e: unknown) => void;
    request.mockResolvedValueOnce(nodes(row('A'))).mockReturnValueOnce(new Promise((_, rej) => { fail = rej; }));
    mount();
    await tick();
    setHash(`${BASE}?study=B`);
    fire();
    setHash('#/plugins/other-plugin/');
    replaceSpy.mockClear();
    fail(new Error('net'));
    await tick();
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it('sends navigation:back, not a push, when the first load fails and there is a previous entry', async () => {
    setHash(`${BASE}?study=missing`);
    history.replaceState({ back: '/plugins/studies-plugin/' }, '', location.hash);
    request.mockResolvedValueOnce(nodes());
    mount();
    await tick();
    expect(send).toHaveBeenCalledWith('navigation:back');
    expect(send).not.toHaveBeenCalledWith('navigation:request', expect.anything());
  });

  it('replaces the entry with the overview when the first load fails and back is null', async () => {
    setHash(`${BASE}?study=missing`);
    history.replaceState({ back: null, current: `/plugins/strategus-plugin/?study=missing` }, '', location.hash);
    installSingleSpaModel();
    request.mockResolvedValueOnce(nodes());
    const len = history.length;
    mount();
    await tick();
    expect(replaceSpy).toHaveBeenCalledWith('#/plugins/studies-plugin/');
    expect(location.hash).toBe('#/plugins/studies-plugin/');
    expect(history.state.current).toBe('/plugins/studies-plugin/');
    expect(history.length).toBe(len);
    expect(send).not.toHaveBeenCalled();
    // the echoed popstate is rejected by the path guard: no further load
    expect(fetchedIds()).toEqual(['missing']);
  });

  it('still pushes the overview when the editor closes (mode list)', async () => {
    setHash(`${BASE}?study=A`);
    history.replaceState({ back: '/x' }, '', location.hash);
    request.mockResolvedValueOnce(nodes(row('A')));
    mount();
    await tick();
    useStudiesStore().closeEditor();
    await tick();
    expect(send).toHaveBeenCalledWith('navigation:request', { path: '/plugins/studies-plugin/' });
    expect(send).not.toHaveBeenCalledWith('navigation:back');
  });

  it('goes to the overview, not ?new=1, when a switch fails while the first load is pending', async () => {
    setHash(`${BASE}?study=A`);
    installSingleSpaModel();
    let resolveA!: (v: unknown) => void;
    request.mockReturnValueOnce(new Promise((r) => { resolveA = r; })).mockResolvedValueOnce(nodes());
    mount();
    setHash(`${BASE}?study=B`);
    fire();
    await tick();
    resolveA(nodes(row('A')));
    await tick();
    expect(replaceSpy).toHaveBeenCalledWith('#/plugins/studies-plugin/');
    expect(replaceSpy).not.toHaveBeenCalledWith(expect.stringContaining('new=1'));
  });

  it('going back to A while B is loading supersedes B', async () => {
    setHash(`${BASE}?study=A`);
    installSingleSpaModel();
    let resolveB!: (v: unknown) => void;
    request.mockResolvedValueOnce(nodes(row('A')))
      .mockReturnValueOnce(new Promise((r) => { resolveB = r; }))
      .mockResolvedValueOnce(nodes(row('A')));
    mount();
    await tick();
    setHash(`${BASE}?study=B`);
    fire();
    setHash(`${BASE}?study=A`);
    fire();
    await tick();
    resolveB(nodes(row('B')));
    await tick();
    expect(fetchedIds()).toEqual(['A', 'B', 'A']);
    expect(useStudiesStore().currentRowId).toBe('A');
    expect(useStrategusStore().studyName).toBe('Study A');
    expect(location.hash).toBe(`${BASE}?study=A`);
  });

  it('does not navigate to the overview when the first load fails after the user left the plugin', async () => {
    setHash(`${BASE}?study=A`);
    let fail!: (e: unknown) => void;
    request.mockReturnValueOnce(new Promise((_, rej) => { fail = rej; }));
    mount();
    setHash('#/plugins/other-plugin/');
    fail(new Error('net'));
    await tick();
    expect(send).not.toHaveBeenCalled();
  });

  it('closes the type picker when a switch succeeds', async () => {
    setHash(`${BASE}?new=1`);
    request.mockResolvedValueOnce(nodes(row('B')));
    mount();
    await nextTick();
    expect(root!.querySelector('.picker')!.getAttribute('data-open')).toBe('true');
    setHash(`${BASE}?study=B`);
    fire();
    await tick();
    expect(root!.querySelector('.picker')!.getAttribute('data-open')).toBe('false');
  });

  it('rewrites ?new=1 to ?study=<id> after the first save, with no fetch and no new entry', async () => {
    setHash(`${BASE}?new=1`);
    installSingleSpaModel();
    mount();
    await tick();
    const len = history.length;
    request.mockResolvedValueOnce({ createNotebookAnalysisDefinition: { notebookAnalysisDefinition: { rowId: 'R9' } } });
    useStrategusStore().studyName = 'New study';
    await useStudiesStore().saveCurrent();
    await tick();
    expect(replaceSpy).toHaveBeenCalledWith(`${BASE}?study=R9`);
    expect(fetchedIds()).toEqual([]);
    expect(history.length).toBe(len);
  });

  it('does not rewrite the URL after loading from ?definition=', async () => {
    setHash(`${BASE}?definition=A`);
    installSingleSpaModel();
    request.mockResolvedValueOnce(nodes(row('A')));
    mount();
    await tick();
    expect(useStudiesStore().currentRowId).toBe('A');
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it('starts no fetch after unmount', async () => {
    setHash(`${BASE}?study=A`);
    request.mockResolvedValueOnce(nodes(row('A')));
    mount();
    await tick();
    app!.unmount();
    app = null;
    setHash(`${BASE}?study=B`);
    fire();
    await tick();
    expect(fetchedIds()).toEqual(['A']);
  });
});
