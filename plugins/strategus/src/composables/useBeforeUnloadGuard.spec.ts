import { describe, it, expect, vi, afterEach } from 'vitest';
import { createApp, defineComponent, h } from 'vue';
import type { App } from 'vue';
import { createBeforeUnloadHandler, useBeforeUnloadGuard } from './useBeforeUnloadGuard';

function fakeEvent(): BeforeUnloadEvent {
  return { preventDefault: vi.fn(), returnValue: undefined } as unknown as BeforeUnloadEvent;
}

describe('createBeforeUnloadHandler', () => {
  it('does nothing when not dirty', () => {
    const handler = createBeforeUnloadHandler(() => false);
    const e = fakeEvent();
    handler(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(e.returnValue).toBeUndefined();
  });

  it('calls preventDefault and sets returnValue when dirty', () => {
    const handler = createBeforeUnloadHandler(() => true);
    const e = fakeEvent();
    handler(e);
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
    expect(e.returnValue).toBe('');
  });

  it('reads the getter at event time', () => {
    let dirty = false;
    const handler = createBeforeUnloadHandler(() => dirty);

    const clean = fakeEvent();
    handler(clean);
    expect(clean.preventDefault).not.toHaveBeenCalled();

    dirty = true;
    const unsaved = fakeEvent();
    handler(unsaved);
    expect(unsaved.preventDefault).toHaveBeenCalledTimes(1);

    dirty = false;
    const clean2 = fakeEvent();
    handler(clean2);
    expect(clean2.preventDefault).not.toHaveBeenCalled();
  });
});

describe('useBeforeUnloadGuard', () => {
  let app: App | null = null;
  let root: HTMLDivElement | null = null;

  function mountWith(isDirty: () => boolean): void {
    root = document.createElement('div');
    document.body.appendChild(root);
    const Comp = defineComponent({
      setup() {
        useBeforeUnloadGuard(isDirty);
        return () => h('div');
      },
    });
    app = createApp(Comp);
    app.mount(root);
  }

  function fire(): Event {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return e;
  }

  afterEach(() => {
    app?.unmount();
    root?.remove();
    app = null;
    root = null;
  });

  it('adds the window listener on mount and removes it on unmount', () => {
    let dirty = true;
    mountWith(() => dirty);

    expect(fire().defaultPrevented).toBe(true);

    dirty = false;
    expect(fire().defaultPrevented).toBe(false);

    dirty = true;
    app!.unmount();
    app = null;
    expect(fire().defaultPrevented).toBe(false);
  });

  it('does not prevent unload while clean', () => {
    mountWith(() => false);
    expect(fire().defaultPrevented).toBe(false);
  });
});
