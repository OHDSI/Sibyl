import { describe, it, expect, afterEach } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import type { App } from 'vue';
import { createVuetify } from 'vuetify';
import UnsavedChangesDialog from '../src/components/UnsavedChangesDialog.vue';

// jsdom does not implement visualViewport; Vuetify's VOverlay reads the bare global.
if (typeof window !== 'undefined' && !('visualViewport' in window)) {
  Object.defineProperty(window, 'visualViewport', { value: undefined, writable: true, configurable: true });
}

// No @vue/test-utils in this plugin: drive the component with Vue's runtime.
let app: App | null = null;
let root: HTMLDivElement | null = null;
const emitted: Record<string, number> = {};
const open = ref(false);

function mountDialog(isOpen: boolean): void {
  open.value = isOpen;
  root = document.createElement('div');
  document.body.appendChild(root);
  app = createApp({
    render() {
      return h(UnsavedChangesDialog, {
        open: open.value,
        onStay: () => { emitted.stay = (emitted.stay ?? 0) + 1; },
        onLeave: () => { emitted.leave = (emitted.leave ?? 0) + 1; },
      });
    },
  });
  app.use(createVuetify());
  app.mount(root);
}

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i++) await nextTick();
  await new Promise(r => setTimeout(r, 0));
  await nextTick();
}

const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;

afterEach(() => {
  app?.unmount();
  root?.remove();
  app = null;
  root = null;
  document.body.innerHTML = '';
  for (const k of Object.keys(emitted)) delete emitted[k];
});

describe('UnsavedChangesDialog', () => {
  it('renders title, body and both buttons when open', async () => {
    mountDialog(true);
    await flush();
    expect(byId('unsaved-changes-dialog')).not.toBeNull();
    const text = document.body.textContent ?? '';
    expect(text).toContain('You have unsaved changes');
    expect(text).toContain('If you navigate away now, any unsaved changes will be lost. This action cannot be undone.');
    expect(byId('stay-page-button')?.textContent).toContain('Stay on page');
    expect(byId('leave-page-button')?.textContent).toContain('Leave without saving');
  });

  it('renders nothing while closed', async () => {
    mountDialog(false);
    await flush();
    expect(byId('unsaved-changes-dialog')).toBeNull();
  });

  it('emits stay when Stay on page is clicked', async () => {
    mountDialog(true);
    await flush();
    byId('stay-page-button')!.click();
    await flush();
    expect(emitted.stay).toBe(1);
    expect(emitted.leave).toBeUndefined();
  });

  it('emits leave when Leave without saving is clicked', async () => {
    mountDialog(true);
    await flush();
    byId('leave-page-button')!.click();
    await flush();
    expect(emitted.leave).toBe(1);
    expect(emitted.stay).toBeUndefined();
  });

  it('focuses the Stay button when the dialog opens', async () => {
    mountDialog(false);
    await flush();
    open.value = true;
    await flush();
    expect(document.activeElement).toBe(byId('stay-page-button'));
  });
});
