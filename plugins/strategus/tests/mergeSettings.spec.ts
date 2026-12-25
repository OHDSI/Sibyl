import { describe, it, expect } from 'vitest';
import { overlay, overlayArrayByIndex, overlayScalarArrayKeepTail } from '../src/services/mergeSettings';
describe('overlay', () => {
  it('keeps base keys, replaces managed keys, recurses plain objects', () => {
    const base = { a: 1, nested: { keep: 9, managed: 0 } };
    const managed = { nested: { managed: 5 } };
    expect(overlay(base, managed)).toEqual({ a: 1, nested: { keep: 9, managed: 5 } });
  });
});

describe('retaining imported options during serialization', () => {
  it('preserves unmodelled structures but allows explicitly cleared scalars and empty arrays', () => {
    const imported = { extra: { value: 1 }, ids: [1], flag: true, removed: [4] };
    expect(overlay(imported, { extra: null, ids: null, flag: null, removed: [] }))
      .toEqual({ extra: { value: 1 }, ids: [1], flag: null, removed: [] });
    expect(imported).toEqual({ extra: { value: 1 }, ids: [1], flag: true, removed: [4] });
  });

  it('preserves only the raw tail of a derived list and keeps nested settings by index', () => {
    const raw = [{ id: 1, settings: { weight: 2 } }, { id: 2 }, { id: 3 }];
    const edited = [{ id: 4, settings: { active: false } }];
    const merged = { id: 4, settings: { weight: 2, active: false } };
    expect(overlayArrayByIndex(raw, edited)).toEqual([merged]);
    expect(overlayArrayByIndex(raw, edited, { keepRawTail: true }))
      .toEqual([merged, { id: 2 }, { id: 3 }]);
    expect(overlayArrayByIndex(undefined, edited)).toEqual(edited);
    expect(overlayArrayByIndex(raw, [null, 0, [1], 4])).toEqual([null, 0, [1], 4]);
    expect(overlayArrayByIndex([null, [3]], [{ a: 1 }, { b: 2 }])).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it('retains trailing IDs without mutating or aliasing the supplied IDs', () => {
    const ids = [7];
    expect(overlayScalarArrayKeepTail([1, 2, 3], ids)).toEqual([7, 2, 3]);
    expect(overlayScalarArrayKeepTail([], ids)).not.toBe(ids);
    expect(overlayScalarArrayKeepTail(null, ids)).toEqual([7]);
    expect(ids).toEqual([7]);
  });
});

it('keeps explicitly cleared arrays empty when the imported field was not an array', () => {
  expect(overlayArrayByIndex(null, [], { keepRawTail: true })).toEqual([]);
  expect(overlayScalarArrayKeepTail(42, [])).toEqual([]);
});
