import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { enableAutoUnmount, mount, flushPromises } from '@vue/test-utils';
import NotebookList from '../src/views/NotebookListView.vue';
import { useNotebooksStore } from '../src/store/useNotebooksStore';

enableAutoUnmount(afterEach);
beforeEach(() => { setActivePinia(createPinia()); });

function list() {
  const store = useNotebooksStore();
  vi.spyOn(store, 'fetch').mockResolvedValue();
  const update = vi.spyOn(store, 'update').mockResolvedValue(undefined as never);
  const remove = vi.spyOn(store, 'remove').mockResolvedValue();
  const duplicate = vi.spyOn(store, 'duplicate').mockResolvedValue(undefined as never);
  store.notebooks = ['mine', 'shared'].map(rowId => ({
    rowId, name: rowId, description: '', updatedAt: '2026-01-01', createdAt: '2026-01-01',
    deletedAt: null, canEdit: rowId === 'mine',
  }));
  const view = mount(NotebookList, { global: { stubs: {
    AtlasDataTable: {
      props: ['items'],
      template: '<section v-for="item in items" :key="item.rowId"><slot name="item.name" :item="item"/><slot name="item.updatedAt" :item="item"/><slot name="item.actions" :item="item"/></section>',
    },
  } } });
  return { update, remove, duplicate, view };
}

it('allows opening and duplicating shared notebooks but hides destructive actions', async () => {
  const { view, duplicate } = list();
  const shared = view.findAll('section').at(-1)!;
  expect(shared.find('[aria-label="Rename"]').exists()).toBe(false);
  expect(shared.find('[aria-label="Delete"]').exists()).toBe(false);
  await shared.findAll('button').find(button => button.text() === 'shared')!.trigger('click');
  expect(view.emitted('open')).toEqual([['shared']]);
  await shared.get('[aria-label="Duplicate"]').trigger('click');
  expect(duplicate).toHaveBeenCalledWith('shared');
});

it('trims names, avoids unchanged writes and requires confirmation to delete', async () => {
  const { view, update, remove } = list();
  const action = (name: string) => view.findAll('.actions button').find(b => b.text() === name)!.trigger('click');
  for (const name of [' mine ', ' updated ']) {
    await view.get('[aria-label="Rename"]').trigger('click');
    await view.get('input').setValue(name);
    await action('Rename');
    await flushPromises();
  }
  expect(update.mock.calls).toEqual([['mine', { name: 'updated' }]]);
  await view.get('[aria-label="Delete"]').trigger('click');
  await action('Cancel');
  expect(remove).not.toHaveBeenCalled();
  await view.get('[aria-label="Delete"]').trigger('click');
  await action('Delete');
  expect(remove.mock.calls).toEqual([['mine']]);
});
