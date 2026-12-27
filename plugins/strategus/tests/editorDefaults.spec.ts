import { afterEach, expect, it, vi } from 'vitest';
import { editorDefaults } from '../src/editorDefaults';

afterEach(() => vi.unstubAllGlobals());

it('adds Atlas control colors while preserving host choices and leaving them unchanged', () => {
  const defaults = {
    VSelect: { density: 'comfortable' },
    VCheckbox: { color: 'secondary' },
    VTextField: { rounded: 'lg' },
  };
  vi.stubGlobal('__atlasUiConfig', { defaults });
  const editor = editorDefaults();
  expect(editor.VSelect).toEqual({ density: 'comfortable', color: 'primary' });
  expect(editor.VCheckbox).toEqual({ color: 'secondary', hideDetails: 'auto' });
  expect(editor.VTextField).toEqual({ rounded: 'lg', color: 'primary' });
  expect(defaults.VSelect).toEqual({ density: 'comfortable' });
});

it('uses Atlas defaults without a browser host', () => {
  vi.stubGlobal('window', undefined);
  const editor = editorDefaults();
  expect(editor.VSelect).toMatchObject({ variant: 'outlined', color: 'primary' });
  expect(editor.VCheckbox.color).toBe('primary');
  expect(editor.VSwitch.color).toBe('primary');
  expect(editor.VTextarea).toMatchObject({ variant: 'outlined', color: 'primary' });
});
