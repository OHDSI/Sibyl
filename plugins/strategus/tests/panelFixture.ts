import { afterEach, beforeEach, expect, vi } from 'vitest';
import { createApp, nextTick, type App, type Component } from 'vue';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { createVuetify } from 'vuetify';
import { VExpandTransition, VListItemTitle, VListItemSubtitle } from 'vuetify/components';
import { useStrategusStore } from '../src/store/useStrategusStore';

export let pinia: Pinia;
let app: App;
export let root: HTMLDivElement;
export let store: ReturnType<typeof useStrategusStore>;

beforeEach(() => {
  vi.stubGlobal('visualViewport', undefined);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  root = document.createElement('div');
  document.body.appendChild(root);
  pinia = createPinia();
  setActivePinia(pinia);
  store = useStrategusStore(pinia);
});

afterEach(() => {
  app?.unmount();
  root.remove();
  setActivePinia(undefined);
  vi.unstubAllGlobals();
});

export async function render(panel: Component) {
  app = createApp(panel);
  app.use(pinia);
  app.provide('messageBus', null);
  app.use(createVuetify({ components: { VExpandTransition, VListItemTitle, VListItemSubtitle } }));
  app.mount(root);
  await nextTick();
}


export function seedCohorts() {
  store.cohorts = [
    { cohortId: 12, cohortName: 'Exposed', role: 'Target', subjectCount: null, cohortDefinition: '' },
    { cohortId: 47, cohortName: 'Stroke', role: 'Outcome', subjectCount: null, cohortDefinition: '' },
  ];
  store.outcomes = [{ cohortId: 47, cleanWindow: 0 }];
}

// Vuetify teleports dialogs outside the component root.
export const dialog = () => document.querySelector<HTMLElement>('.v-overlay--active [role="document"]')
  ?? document.querySelector<HTMLElement>('.v-overlay--active')!;

export async function clickAction(container: HTMLElement, label: string) {
  const action = Array.from(container.querySelectorAll('button')).find(
    b => b.textContent?.trim() === label || b.getAttribute('aria-label') === label
  );
  if (!action) throw new Error('Missing action ' + label + ' in ' + container.textContent?.slice(0, 170));
  expect(action.disabled).toBe(false);
  action.click();
  await nextTick();
  await nextTick();
}

export async function inputValue(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
}

export async function setNumbers(container: Element, values: number[]) {
  const inputs = container.querySelectorAll<HTMLInputElement>('input[type=number]');
  expect(inputs).toHaveLength(values.length);
  for (const [i, value] of values.entries()) await inputValue(inputs[i], String(value));
}

// Open the Vuetify combobox and choose an option in its teleported list.
export async function choose(container: Element, index: number, label: string) {
  const field = container.querySelectorAll('.v-select .v-field')[index];
  expect(field, 'select ' + index).toBeDefined();
  field.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
  field.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  const option = () => Array.from(document.querySelectorAll<HTMLElement>('.v-menu.v-overlay--active .v-list-item'))
    .find(item => item.textContent?.trim() === label);
  await vi.waitFor(() => expect(option(), label).toBeDefined());
  option()!.click();
  await nextTick();
  if (field.closest('.v-select--multiple') && document.querySelector('.v-menu.v-overlay--active')) {
    field.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  }
  await nextTick();
}
