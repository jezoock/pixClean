import { describe, expect, it } from 'vitest';
import { normalizeOptions } from './options';
import { addPaletteColor, anchorLegacyOverrides, deletePaletteColor, lockPaletteColor, mergePaletteColors, resetPaletteColor, setPaletteColor } from './palette-edits';
import type { EngineOptions, PaletteEdit, PaletteEntry } from './types';

const entry = (id: string, baseRgb: [number, number, number]) => ({ id, baseRgb });
const edit = (o: EngineOptions, id: string): PaletteEdit | undefined => o.palette.edits.find(e => e.id === id);

describe('palette edit helpers', () => {
  it('return normalised options and never mutate their input', () => {
    const input = normalizeOptions({ maxColors: 5 });
    const snapshot = JSON.stringify(input);
    const out = setPaletteColor(input, entry('c1', [1, 2, 3]), [9, 9, 9]);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(normalizeOptions(out)).toEqual(out);
    expect(out.maxColors).toBe(5);
  });

  it('setPaletteColor records an override anchored on the current computed colour, and null restores it', () => {
    let o = setPaletteColor({}, entry('c1', [10, 20, 30]), [1, 2, 3]);
    expect(edit(o, 'c1')).toEqual({ id: 'c1', anchor: [10, 20, 30], rgb: [1, 2, 3], locked: false, deleted: false, mergeInto: null, added: false });
    // A later edit follows the entry's current colour.
    o = setPaletteColor(o, entry('c1', [12, 22, 32]), [4, 5, 6]);
    expect(edit(o, 'c1')).toMatchObject({ anchor: [12, 22, 32], rgb: [4, 5, 6] });
    expect(edit(setPaletteColor(o, entry('c1', [12, 22, 32]), null), 'c1')?.rgb).toBeNull();
  });

  it('lockPaletteColor locks (and unlocks) without moving the anchor of a locked entry', () => {
    const locked = lockPaletteColor({}, entry('c2', [50, 50, 50]));
    expect(edit(locked, 'c2')).toMatchObject({ locked: true, anchor: [50, 50, 50] });
    const recoloured = setPaletteColor(locked, entry('c2', [99, 99, 99]), [7, 7, 7]);
    expect(edit(recoloured, 'c2')).toMatchObject({ locked: true, anchor: [50, 50, 50], rgb: [7, 7, 7] });
    expect(edit(lockPaletteColor(recoloured, entry('c2', [7, 7, 7]), false), 'c2')?.locked).toBe(false);
  });

  it('deletePaletteColor marks an entry deleted (unlocking it) and removes an added colour outright', () => {
    const o = deletePaletteColor(lockPaletteColor({}, entry('c3', [1, 1, 1])), entry('c3', [1, 1, 1]));
    expect(edit(o, 'c3')).toMatchObject({ deleted: true, locked: false });
    const { options, id } = addPaletteColor({}, [5, 5, 5]);
    expect(deletePaletteColor(options, entry(id, [5, 5, 5])).palette.edits).toEqual([]);
  });

  it('mergePaletteColors points the source at the target and gives the target an identity edit', () => {
    const o = mergePaletteColors({}, entry('c1', [1, 1, 1]), entry('c2', [2, 2, 2]));
    expect(edit(o, 'c1')).toMatchObject({ mergeInto: 'c2', anchor: [1, 1, 1] });
    expect(edit(o, 'c2')).toEqual({ id: 'c2', anchor: [2, 2, 2], rgb: null, locked: false, deleted: false, mergeInto: null, added: false });
    expect(mergePaletteColors(o, entry('c1', [1, 1, 1]), entry('c1', [1, 1, 1]))).toEqual(o);
  });

  it('addPaletteColor picks an id unused by edits and host colours', () => {
    const base = normalizeOptions({ palette: { hostColors: [{ id: 'u1', rgb: [0, 0, 0] }], edits: [{ id: 'u2', anchor: [0, 0, 0] }] } });
    const { options, id } = addPaletteColor(base, [1, 2, 3]);
    expect(id).toBe('u3');
    expect(edit(options, id)).toMatchObject({ added: true, anchor: [1, 2, 3], rgb: null });
    // Recolouring an added colour moves it.
    expect(edit(setPaletteColor(options, entry(id, [1, 2, 3]), [4, 5, 6]), id)).toMatchObject({ anchor: [4, 5, 6], rgb: null });
  });

  it('resetPaletteColor forgets an entry', () => {
    const o = setPaletteColor({}, entry('c1', [1, 1, 1]), [2, 2, 2]);
    expect(resetPaletteColor(o, 'c1').palette.edits).toEqual([]);
  });

  it('anchorLegacyOverrides keeps an existing override and drops ranks that point nowhere', () => {
    const palette = [entry('c1', [1, 1, 1]), entry('c2', [2, 2, 2])] as PaletteEntry[];
    const o = normalizeOptions({
      paletteOverrides: [
        { index: 0, rgb: [9, 9, 9] },
        { index: 1, rgb: [8, 8, 8] },
        { index: 7, rgb: [7, 7, 7] },
      ],
      palette: { edits: [{ id: 'c2', anchor: [2, 2, 2], rgb: [5, 5, 5] }] },
    });
    const out = anchorLegacyOverrides(o, { palette });
    expect(out.palette.legacyOverrides).toEqual([]);
    expect(out.palette.edits.map(e => [e.id, e.rgb])).toEqual([
      ['c1', [9, 9, 9]],
      ['c2', [5, 5, 5]],
    ]);
  });
});
