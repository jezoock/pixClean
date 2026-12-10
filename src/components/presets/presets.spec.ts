import { describe, expect, it } from 'vitest';
import { DEFAULT_OPTIONS, normalizeOptions } from '../../engine';
import {
  BUILTIN_PRESETS,
  MAX_NAME_LENGTH,
  MAX_USER_PRESETS,
  addPreset,
  allPresets,
  applyPreset,
  cleanName,
  deletePreset,
  matchesPreset,
  normalizePresets,
  presetOf,
  renamePreset,
} from './presets';

const imageSpecific = normalizeOptions({
  pixelSize: 8,
  offsetX: 3,
  offsetY: 2,
  maxColors: 8,
  background: { mode: 'point', point: { x: 5, y: 6 }, tolerance: 40 },
  palette: {
    hostColors: [{ id: 'h', rgb: [1, 2, 3] }],
    edits: [{ id: 'e', anchor: [1, 1, 1], rgb: [9, 9, 9], locked: false, deleted: false, mergeInto: null, added: false }],
  },
});

describe('presetOf / applyPreset', () => {
  it('leaves out the grid, the palette edits, the host colours and the background point', () => {
    const p = presetOf(imageSpecific);
    const json = JSON.stringify(p);
    expect(json).not.toContain('pixelSize');
    expect(json).not.toContain('offset');
    expect(json).not.toContain('edits');
    expect(json).not.toContain('hostColors');
    expect(json).not.toContain('"point":');
    expect(p.maxColors).toBe(8);
    expect(p.background.tolerance).toBe(40);
  });

  it('applies the settings and keeps the image-specific parts', () => {
    const preset = BUILTIN_PRESETS.find(p => p.id === 'builtin:ai-sprite')!;
    const out = applyPreset(imageSpecific, preset.options);
    expect(out.maxColors).toBe(16);
    expect(out.metric).toBe('oklab');
    expect(out.background.mode).toBe('auto');
    expect(out.pixelSize).toBe(8);
    expect(out.offsetX).toBe(3);
    expect(out.palette.edits).toEqual(imageSpecific.palette.edits);
    expect(out.palette.hostColors).toEqual(imageSpecific.palette.hostColors);
    expect(out.background.point).toEqual({ x: 5, y: 6 });
    expect(matchesPreset(out, preset.options)).toBe(true);
    expect(matchesPreset(imageSpecific, preset.options)).toBe(false);
  });

  it('round-trips through JSON and is idempotent', () => {
    const p = presetOf(imageSpecific);
    expect(JSON.parse(JSON.stringify(p))).toEqual(p);
    expect(presetOf(applyPreset(DEFAULT_OPTIONS as never, p))).toEqual(p);
    expect(applyPreset(applyPreset(imageSpecific, p), p)).toEqual(applyPreset(imageSpecific, p));
  });

  it('ships valid built-ins with distinct ids and names', () => {
    expect(BUILTIN_PRESETS.length).toBeGreaterThanOrEqual(3);
    expect(new Set(BUILTIN_PRESETS.map(p => p.id)).size).toBe(BUILTIN_PRESETS.length);
    expect(new Set(BUILTIN_PRESETS.map(p => p.name)).size).toBe(BUILTIN_PRESETS.length);
    for (const p of BUILTIN_PRESETS) expect(presetOf(p.options)).toEqual(p.options);
  });
});

describe('cleanup in presets', () => {
  it('saves and applies pixelPerfect, and older presets default to off', () => {
    const on = normalizeOptions({ cleanup: { pixelPerfect: true } });
    const p = presetOf(on);
    expect(p.cleanup.pixelPerfect).toBe(true);
    expect(applyPreset(normalizeOptions(), p).cleanup.pixelPerfect).toBe(true);
    expect(matchesPreset(normalizeOptions(), p)).toBe(false);
    const old: Partial<typeof p> = { ...p };
    delete old.cleanup;
    expect(presetOf({ ...old, version: 4 }).cleanup.pixelPerfect).toBe(false);
  });
});

describe('user presets', () => {
  it('adds, renames and deletes', () => {
    let list = [] as ReturnType<typeof normalizePresets>;
    const added = addPreset(list, '  Mon   réglage ', imageSpecific);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    list = added.presets;
    expect(list[0].name).toBe('Mon réglage');
    expect(list[0].id).toBe('user:1');

    const second = addPreset(list, 'Autre', DEFAULT_OPTIONS as never);
    expect(second.ok && second.id).toBe('user:2');

    const renamed = renamePreset(list, 'user:1', 'Renommé');
    expect(renamed.ok && renamed.presets[0].name).toBe('Renommé');

    const removed = deletePreset(list, 'user:1');
    expect(removed.ok && removed.presets).toEqual([]);
    // Ids are not reused while a later one exists.
    const both = second.ok ? second.presets : [];
    const afterDelete = deletePreset(both, 'user:1');
    const third = afterDelete.ok ? addPreset(afterDelete.presets, 'Troisième', imageSpecific) : null;
    expect(third && third.ok && third.id).toBe('user:3');
  });

  it('refuses empty, taken (case-insensitive, built-ins included), full and unknown', () => {
    const base = addPreset([], 'A', imageSpecific);
    const list = base.ok ? base.presets : [];
    expect(addPreset(list, '   ', imageSpecific)).toEqual({ ok: false, error: 'empty' });
    expect(addPreset(list, 'a', imageSpecific)).toEqual({ ok: false, error: 'taken' });
    expect(addPreset(list, 'fidèle', imageSpecific)).toEqual({ ok: false, error: 'taken' });
    expect(renamePreset(list, 'user:1', 'A').ok).toBe(true); // its own name is fine
    expect(renamePreset(list, 'nope', 'B')).toEqual({ ok: false, error: 'unknown' });
    expect(deletePreset(list, 'builtin:faithful')).toEqual({ ok: false, error: 'unknown' });
    const full = Array.from({ length: MAX_USER_PRESETS }, (_, i) => ({ id: `user:${i + 1}`, name: `P${i}`, options: presetOf(imageSpecific) }));
    expect(addPreset(full, 'Encore', imageSpecific)).toEqual({ ok: false, error: 'full' });
  });

  it('cleans names', () => {
    expect(cleanName('  a \n b ')).toBe('a b');
    expect(cleanName('x'.repeat(100))).toHaveLength(MAX_NAME_LENGTH);
    expect(cleanName(42)).toBe('');
  });

  it('lists built-ins first', () => {
    const added = addPreset([], 'Zed', imageSpecific);
    const names = allPresets(added.ok ? added.presets : []).map(p => p.name);
    expect(names[names.length - 1]).toBe('Zed');
    expect(names).toHaveLength(BUILTIN_PRESETS.length + 1);
  });
});

describe('normalizePresets', () => {
  it('drops garbage, built-in ids and duplicates, and normalizes the options', () => {
    const out = normalizePresets([
      null,
      'x',
      { id: 'user:1', name: 'Ok', options: { maxColors: 9999, metric: 'nope', background: { mode: 'auto', tolerance: -4 } } },
      { id: 'user:1', name: 'Same id', options: {} },
      { id: 'user:2', name: 'ok', options: {} },
      { id: 'builtin:x', name: 'Fake', options: {} },
      { id: 'user:3', name: 'Fidèle', options: {} },
      { id: 'user:4', name: '', options: {} },
      { id: 'user:5', name: 'No options' },
    ]);
    expect(out.map(p => p.id)).toEqual(['user:1']);
    expect(out[0].options.maxColors).toBe(256);
    expect(out[0].options.metric).toBe('redmean');
    expect(out[0].options.background.tolerance).toBe(0);
    expect(normalizePresets('nope')).toEqual([]);
  });
});

describe('grid group in presets', () => {
  const multipass = normalizeOptions({
    pixelSize: 6.4,
    offsetX: 1.5,
    grid: { recompute: 'multipass', wholePixels: true, multipass: { adapt: 'cells', tolerance: 0.8, maxPasses: 4, extra: 'preserve-ratio' } },
  });

  it('saves the recompute, its settings and whole pixels, but not the size and the offsets', () => {
    const p = presetOf(multipass);
    expect(p.grid).toEqual({ recompute: 'multipass', wholePixels: true, multipass: { adapt: 'cells', tolerance: 0.8, maxPasses: 4, extra: 'preserve-ratio' } });
    expect(JSON.stringify(p)).not.toContain('pixelSize');
    expect(JSON.parse(JSON.stringify(p))).toEqual(p);
    for (const builtin of BUILTIN_PRESETS) expect(builtin.options.grid).toEqual(DEFAULT_OPTIONS.grid);
  });

  it('applies the grid group, keeping the size and offsets of the image (rounded when the preset wants whole pixels)', () => {
    const current = normalizeOptions({ pixelSize: 7.4, offsetX: 2.6, offsetY: 1 });
    const out = applyPreset(current, presetOf(multipass));
    expect(out.grid).toEqual(presetOf(multipass).grid);
    expect([out.pixelSize, out.offsetX, out.offsetY]).toEqual([7, 3, 1]);
    expect(matchesPreset(out, presetOf(multipass))).toBe(true);
    // Back to a built-in: uniform grid, fractions allowed again (the rounded values stay).
    const back = applyPreset(out, BUILTIN_PRESETS[0].options);
    expect(back.grid).toEqual(DEFAULT_OPTIONS.grid);
    expect(back.pixelSize).toBe(7);
  });

  it('tells presets apart by their grid group', () => {
    const uniform = presetOf(normalizeOptions());
    expect(matchesPreset(multipass, uniform)).toBe(false);
    expect(matchesPreset(normalizeOptions({ grid: { multipass: { tolerance: 0.7 } } }), uniform)).toBe(false);
  });

  it('gives presets stored before the grid group (version 6 and older) the uniform grid, without whole pixels', () => {
    const stored = { version: 6, samplingMode: 'center', maxColors: 12, alphaThreshold: 100, despeckle: true, metric: 'oklab', cleanup: { pixelPerfect: true } };
    const [loaded] = normalizePresets([{ id: 'user:1', name: 'Ancien', options: stored }]);
    expect(loaded.options.version).toBe(DEFAULT_OPTIONS.version);
    expect(loaded.options.grid).toEqual(DEFAULT_OPTIONS.grid);
    expect(loaded.options).toMatchObject({ samplingMode: 'center', maxColors: 12, alphaThreshold: 100, despeckle: true, metric: 'oklab', cleanup: { pixelPerfect: true } });
    const applied = applyPreset(multipass, loaded.options);
    expect(applied.grid).toEqual(DEFAULT_OPTIONS.grid);
    expect(applied.maxColors).toBe(12);
    expect(matchesPreset(applied, loaded.options)).toBe(true);
  });
});
