import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createApp, h, nextTick, reactive } from 'vue';
import type { App } from 'vue';
import { createVuetify } from 'vuetify';

// jsdom does not implement visualViewport; Vuetify's VOverlay reads the bare global.
if (typeof window !== 'undefined' && !('visualViewport' in window)) {
  Object.defineProperty(window, 'visualViewport', { value: undefined, writable: true, configurable: true });
}

// Stubs follow the studies store contract: isDirty, lastSavedAt, closeEditor, saveCurrent.
const studies = vi.hoisted(() => ({ state: null as unknown as Record<string, unknown> }));
vi.mock('../src/store/useStudiesStore', async () => {
  const { reactive } = await import('vue');
  studies.state = reactive({
    isDirty: false,
    lastSavedAt: null as string | null,
    currentRowId: 'row-1',
    closeEditor: vi.fn(),
    saveCurrent: vi.fn(),
    deleteCurrent: vi.fn(),
  });
  return { useStudiesStore: () => studies.state };
});

vi.mock('../src/store/useStrategusStore', async () => {
  const { reactive } = await import('vue');
  const state = reactive({
    studyName: 'My study',
    activePanel: 'study',
    isModuleEnabled: () => false,
    toggleModule: vi.fn(),
  });
  return { useStrategusStore: () => state };
});

vi.mock('../src/store/validation', () => ({
  useValidation: () => ({ statusFor: () => ({ status: 'neutral', message: '' }) }),
}));

// Children that need the full store are not under test here.
vi.mock('../src/components/SidebarItem.vue', () => ({ default: { render: () => null } }));
vi.mock('../src/components/SidebarActions.vue', () => ({ default: { render: () => null } }));

import SidebarNav from '../src/components/SidebarNav.vue';

let app: App | null = null;
let root: HTMLDivElement | null = null;

function mountNav(): HTMLElement {
  root = document.createElement('div');
  document.body.appendChild(root);
  app = createApp({ render: () => h(SidebarNav) });
  app.use(createVuetify());
  app.mount(root);
  return root;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i++) await nextTick();
  await new Promise(r => setTimeout(r, 0));
  await nextTick();
}

const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const clickBack = () => (document.querySelector('.sidebar-nav__back') as HTMLButtonElement).click();
const s = () => studies.state as {
  isDirty: boolean; lastSavedAt: string | null;
  closeEditor: ReturnType<typeof vi.fn>; saveCurrent: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  s().isDirty = false;
  s().lastSavedAt = null;
  s().closeEditor.mockClear();
  s().saveCurrent.mockClear();
});

afterEach(() => {
  app?.unmount();
  root?.remove();
  app = null;
  root = null;
  document.body.innerHTML = '';
});

describe('SidebarNav save status chip', () => {
  it('says Saved when the study is clean', async () => {
    const el = mountNav();
    await flush();
    const chip = el.querySelector('[data-testid="study-status-chip"]');
    expect(chip?.textContent?.trim()).toBe('Saved');
    expect(el.textContent).not.toContain('Unsaved changes');
  });

  it('says Unsaved changes when the study is dirty', async () => {
    s().isDirty = true;
    const el = mountNav();
    await flush();
    expect(el.querySelector('[data-testid="study-status-chip"]')?.textContent?.trim()).toBe('Unsaved changes');
  });

  it('switches the chip when the study becomes dirty', async () => {
    const el = mountNav();
    await flush();
    s().isDirty = true;
    await flush();
    expect(el.querySelector('[data-testid="study-status-chip"]')?.textContent?.trim()).toBe('Unsaved changes');
  });

  it('shows the last saved time next to the chip when clean', async () => {
    const iso = '2026-03-04T10:20:30.000Z';
    s().lastSavedAt = iso;
    const el = mountNav();
    await flush();
    const expected = new Date(iso).toLocaleString();
    expect(el.querySelector('[data-testid="study-last-saved"]')?.textContent).toContain(expected);
    expect(el.querySelector('[data-testid="study-status-chip"]')?.getAttribute('title')).toBe(expected);
  });

  it('does not show a last saved time when dirty', async () => {
    s().isDirty = true;
    s().lastSavedAt = '2026-03-04T10:20:30.000Z';
    const el = mountNav();
    await flush();
    expect(el.querySelector('[data-testid="study-last-saved"]')).toBeNull();
  });
});

describe('SidebarNav All Studies', () => {
  it('closes at once when clean and never saves', async () => {
    mountNav();
    await flush();
    clickBack();
    await flush();
    expect(s().closeEditor).toHaveBeenCalledTimes(1);
    expect(s().saveCurrent).not.toHaveBeenCalled();
    expect(byId('unsaved-changes-dialog')).toBeNull();
  });

  it('opens the warning dialog when dirty and does not close the editor', async () => {
    s().isDirty = true;
    mountNav();
    await flush();
    clickBack();
    await flush();
    expect(byId('unsaved-changes-dialog')).not.toBeNull();
    expect(s().closeEditor).not.toHaveBeenCalled();
    expect(s().saveCurrent).not.toHaveBeenCalled();
  });

  it('Stay on page keeps the editor open', async () => {
    s().isDirty = true;
    mountNav();
    await flush();
    clickBack();
    await flush();
    byId('stay-page-button')!.click();
    await flush();
    expect(s().closeEditor).not.toHaveBeenCalled();
    expect(s().saveCurrent).not.toHaveBeenCalled();
    // The overlay may linger in the DOM while its leave transition runs.
    expect(document.querySelector('.v-overlay--active')).toBeNull();
  });

  it('Leave without saving closes the editor and never saves', async () => {
    s().isDirty = true;
    mountNav();
    await flush();
    clickBack();
    await flush();
    byId('leave-page-button')!.click();
    await flush();
    expect(s().closeEditor).toHaveBeenCalledTimes(1);
    expect(s().saveCurrent).not.toHaveBeenCalled();
  });
});
