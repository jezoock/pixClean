import { describe, expect, it } from 'vitest';
import { DEFAULT_OPTIONS, LIMITS, OPTIONS_VERSION, normalizeOptions } from './options';
import type { EngineOptionsInput } from './types';

describe('normalizeOptions', () => {
  it('fills every default and stamps version 7', () => {
    const o = normalizeOptions();
    expect(o).toEqual(DEFAULT_OPTIONS);
    expect(o.version).toBe(7);
    expect(OPTIONS_VERSION).toBe(7);
    expect(normalizeOptions({})).toEqual(o);
    expect(normalizeOptions(null)).toEqual(o);
  });

  it('returns a fresh object each time (defaults cannot be mutated through results)', () => {
    const a = normalizeOptions();
    a.palette.edits.push({ id: 'x', anchor: [1, 2, 3], rgb: null, locked: false, deleted: false, mergeInto: null, added: false });
    a.palette.hostColors.push({ id: 'h', rgb: [1, 2, 3] });
    expect(normalizeOptions().palette.edits).toEqual([]);
    expect(normalizeOptions().palette.hostColors).toEqual([]);
    expect(DEFAULT_OPTIONS.palette.edits).toEqual([]);
    expect(Object.isFrozen(DEFAULT_OPTIONS.palette)).toBe(true);
  });

  it('keeps valid values untouched', () => {
    const input: EngineOptionsInput = {
      pixelSize: 8,
      offsetX: 3,
      offsetY: 2,
      samplingMode: 'median',
      maxColors: 10,
      alphaThreshold: 200,
      despeckle: true,
      cleanup: { pixelPerfect: true },
      background: { mode: 'color', colors: [[1, 2, 3]], point: { x: 4, y: 5 }, tolerance: 30, connectedOnly: false },
      metric: 'oklab',
      palette: {
        source: 'host',
        hostColors: [{ id: 'ink', rgb: [1, 2, 3] }],
        limitHostColors: true,
        edits: [{ id: 'c1', anchor: [4, 5, 6], rgb: [7, 8, 9], locked: true, deleted: false, mergeInto: 'ink', added: false }],
        legacyOverrides: [{ index: 1, rgb: [1, 2, 3] }],
      },
    };
    const grid = { recompute: 'multipass', wholePixels: false, multipass: { adapt: 'cells', tolerance: 0.8, maxPasses: 3, extra: 'preserve-ratio' } } as const;
    expect(normalizeOptions({ version: 7, ...input, grid })).toEqual({ version: 7, ...input, grid, output: { mode: 'grid', scale: 1 } });
  });

  it('clamps numeric values to their supported range', () => {
    const o = normalizeOptions({ pixelSize: 0.2, offsetX: -5, offsetY: 1e9, maxColors: 9999, alphaThreshold: -3 });
    expect(o.pixelSize).toBe(LIMITS.pixelSize.min);
    expect(o.offsetX).toBe(0);
    expect(o.offsetY).toBe(LIMITS.offset.max);
    expect(o.maxColors).toBe(LIMITS.maxColors.max);
    expect(o.alphaThreshold).toBe(0);
    expect(normalizeOptions({ pixelSize: 1e9 }).pixelSize).toBe(LIMITS.pixelSize.max);
    expect(normalizeOptions({ maxColors: 0 }).maxColors).toBe(1);
  });

  it('rounds integer-only fields but keeps fractional grid parameters', () => {
    const o = normalizeOptions({ pixelSize: 7.5, offsetX: 2.25, maxColors: 9.6, alphaThreshold: 127.5 });
    expect(o.pixelSize).toBe(7.5);
    expect(o.offsetX).toBe(2.25);
    expect(o.maxColors).toBe(10);
    expect(o.alphaThreshold).toBe(128);
  });

  it('falls back to defaults for mistyped, unknown or non-finite values', () => {
    const garbage = {
      pixelSize: NaN,
      offsetX: Infinity,
      offsetY: '3',
      samplingMode: 'bicubic',
      maxColors: null,
      alphaThreshold: undefined,
      despeckle: 'yes',
      paletteOverrides: 'nope',
      palette: { source: 'magic', hostColors: 'nope', limitHostColors: 1, edits: {}, legacyOverrides: 3 },
    } as unknown as EngineOptionsInput;
    expect(normalizeOptions(garbage)).toEqual(DEFAULT_OPTIONS);
  });

  it('ignores any incoming version and always emits 6', () => {
    expect(normalizeOptions({ version: 99 }).version).toBe(7);
    expect(normalizeOptions({ version: 1 }).version).toBe(7);
  });

  it('is idempotent', () => {
    const once = normalizeOptions({ pixelSize: 3.3, maxColors: 1000, paletteOverrides: [{ index: 2, rgb: [300, -1, 7.6] }] });
    expect(normalizeOptions(once)).toEqual(once);
    const v2 = normalizeOptions({
      palette: {
        source: 'seeded',
        hostColors: [[1, 2, 3], { rgb: [300, 0, 0] }, { id: 'x', rgb: [4, 5, 6] }],
        edits: [
          { id: 'b', rgb: [1, 1, 1] },
          { id: 'a', anchor: [2.4, 2, 2], mergeInto: 'b', locked: 'yes' as unknown as boolean },
        ],
      },
    });
    expect(normalizeOptions(v2)).toEqual(v2);
    expect(normalizeOptions(JSON.parse(JSON.stringify(v2)))).toEqual(v2);
  });

  it('does not mutate its input', () => {
    const input: EngineOptionsInput = {
      maxColors: 1000,
      paletteOverrides: [{ index: 0, rgb: [999, 0, 0] }],
      palette: { hostColors: [[999, 0, 0]], edits: [{ id: 'a', anchor: [999, 0, 0] }] },
    };
    const snapshot = JSON.stringify(input);
    normalizeOptions(input);
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});

describe('v1 -> v2 migration (paletteOverrides)', () => {
  it('moves v1 rank-based overrides to palette.legacyOverrides and drops the v1 field', () => {
    const v1 = { version: 1, maxColors: 8, paletteOverrides: [{ index: 0, rgb: [1, 2, 3] as [number, number, number] }] };
    const o = normalizeOptions(v1);
    expect(o.version).toBe(7);
    expect(o.maxColors).toBe(8);
    expect(o.palette.legacyOverrides).toEqual([{ index: 0, rgb: [1, 2, 3] }]);
    expect(o.palette.edits).toEqual([]);
    expect('paletteOverrides' in o).toBe(false);
    expect(normalizeOptions(o)).toEqual(o);
  });

  it('treats options without a version as v1, but ignores paletteOverrides on v2 options', () => {
    const overrides = [{ index: 2, rgb: [9, 9, 9] as [number, number, number] }];
    expect(normalizeOptions({ paletteOverrides: overrides }).palette.legacyOverrides).toEqual(overrides);
    expect(normalizeOptions({ version: 2, paletteOverrides: overrides }).palette.legacyOverrides).toEqual([]);
    expect(normalizeOptions({ version: 5, paletteOverrides: overrides }).palette.legacyOverrides).toEqual([]);
  });

  it('keeps the last override per index (like repeated Map.set) and sorts by index', () => {
    const o = normalizeOptions({
      paletteOverrides: [
        { index: 3, rgb: [3, 3, 3] },
        { index: 1, rgb: [1, 1, 1] },
        { index: 3, rgb: [9, 9, 9] },
      ],
    });
    expect(o.palette.legacyOverrides).toEqual([
      { index: 1, rgb: [1, 1, 1] },
      { index: 3, rgb: [9, 9, 9] },
    ]);
  });

  it('clamps and rounds channels, drops invalid entries', () => {
    const bad = [
      null,
      4,
      { index: -1, rgb: [0, 0, 0] },
      { index: 1.5, rgb: [0, 0, 0] },
      { index: 0, rgb: [1, 2] },
      { index: 0 },
    ] as unknown as EngineOptionsInput['paletteOverrides'];
    const o = normalizeOptions({ paletteOverrides: [...bad!, { index: 2, rgb: [300, -4, 127.6] }] });
    expect(o.palette.legacyOverrides).toEqual([{ index: 2, rgb: [255, 0, 128] }]);
  });
});

describe('palette options normalisation', () => {
  it('accepts host colours as [r, g, b] or { id?, rgb }, with default ids, first id wins, invalid ones dropped', () => {
    const o = normalizeOptions({
      palette: {
        source: 'host',
        hostColors: [[300, 1, 2], { rgb: [4, 5, 6] }, { id: 'ink', rgb: [7, 8, 9] }, { id: 'ink', rgb: [0, 0, 0] }, null, [1, 2], { id: 'x' }] as never,
      },
    });
    expect(o.palette.hostColors).toEqual([
      { id: 'host-0', rgb: [255, 1, 2] },
      { id: 'host-1', rgb: [4, 5, 6] },
      { id: 'ink', rgb: [7, 8, 9] },
    ]);
  });

  it('caps the host palette and the edits', () => {
    const hostColors = Array.from({ length: 300 }, (_, i): [number, number, number] => [i % 256, 0, 0]);
    expect(normalizeOptions({ palette: { hostColors } }).palette.hostColors).toHaveLength(LIMITS.hostColors);
    const edits = Array.from({ length: 600 }, (_, i) => ({ id: `e${String(i).padStart(3, '0')}`, anchor: [0, 0, 0] as [number, number, number] }));
    const kept = normalizeOptions({ palette: { edits } }).palette.edits;
    expect(kept).toHaveLength(LIMITS.edits);
    expect(kept[0].id).toBe('e000');
  });

  it('fills edit defaults, sorts by id, keeps the last edit per id and drops edits without id or colour', () => {
    const o = normalizeOptions({
      palette: {
        edits: [
          { id: 'b', anchor: [1, 2, 3], rgb: [400, 0, 0] },
          { id: 'a', rgb: [5, 5, 5], added: true },
          { id: 'b', anchor: [9, 9, 9], locked: true },
          { id: 'self', anchor: [0, 0, 0], mergeInto: 'self' },
          { id: '', anchor: [0, 0, 0] },
          { id: 'none' },
          { id: 'x'.repeat(65), anchor: [0, 0, 0] },
        ],
      },
    });
    expect(o.palette.edits).toEqual([
      { id: 'a', anchor: [5, 5, 5], rgb: [5, 5, 5], locked: false, deleted: false, mergeInto: null, added: true },
      { id: 'b', anchor: [9, 9, 9], rgb: null, locked: true, deleted: false, mergeInto: null, added: false },
      { id: 'self', anchor: [0, 0, 0], rgb: null, locked: false, deleted: false, mergeInto: null, added: false },
    ]);
  });
});

describe('serialisation', () => {
  it('survives a JSON round trip unchanged', () => {
    const o = normalizeOptions({
      pixelSize: 6,
      samplingMode: 'average',
      despeckle: true,
      paletteOverrides: [{ index: 0, rgb: [10, 20, 30] }],
      palette: { source: 'host', hostColors: [[1, 2, 3]], edits: [{ id: 'a', anchor: [1, 2, 3], mergeInto: 'b' }] },
    });
    expect(JSON.parse(JSON.stringify(o))).toEqual(o);
    expect(normalizeOptions(JSON.parse(JSON.stringify(o)))).toEqual(o);
  });

  it('contains only JSON primitives (null included), arrays and plain objects (no Map/Set/typed arrays/undefined)', () => {
    const check = (v: unknown): void => {
      if (v === null) return;
      if (Array.isArray(v)) return v.forEach(check);
      if (v !== null && typeof v === 'object') {
        expect(Object.getPrototypeOf(v)).toBe(Object.prototype);
        return Object.values(v).forEach(check);
      }
      expect(['string', 'number', 'boolean']).toContain(typeof v);
    };
    check(normalizeOptions({ paletteOverrides: [{ index: 0, rgb: [1, 2, 3] }], palette: { hostColors: [[1, 2, 3]], edits: [{ id: 'a', rgb: [1, 2, 3] }] } }));
  });

  it('also survives structuredClone (what postMessage uses)', () => {
    const o = normalizeOptions({ paletteOverrides: [{ index: 0, rgb: [1, 2, 3] }], palette: { edits: [{ id: 'a', rgb: [1, 2, 3] }] } });
    expect(structuredClone(o)).toEqual(o);
  });
});

describe('background options (v2 -> v3 migration)', () => {
  it('adds a default `off` group to v1 and v2 options, keeping the rest', () => {
    const v2 = normalizeOptions({ version: 2, maxColors: 9, palette: { source: 'seeded' } });
    expect(v2.version).toBe(7);
    expect(v2.maxColors).toBe(9);
    expect(v2.palette.source).toBe('seeded');
    expect(v2.background).toEqual({ mode: 'off', colors: [], point: null, tolerance: 16, connectedOnly: true });
    expect(normalizeOptions({ maxColors: 9 }).background).toEqual(v2.background);
    expect(DEFAULT_OPTIONS.background.mode).toBe('off');
  });

  it('clamps and sanitises every field', () => {
    const o = normalizeOptions({
      background: {
        mode: 'nope' as never,
        colors: [[300, -5, 9.6], [1, 2], 'x', [300, 0, 10], null, [0, 0, 0]] as never,
        point: { x: -4, y: 12.9 },
        tolerance: 999,
        connectedOnly: 'yes' as never,
      },
    });
    expect(o.background).toEqual({
      mode: 'off',
      colors: [
        [255, 0, 10],
        [0, 0, 0],
      ],
      point: { x: 0, y: 12 },
      tolerance: LIMITS.backgroundTolerance.max,
      connectedOnly: true,
    });
    expect(normalizeOptions({ background: { tolerance: -3 } }).background.tolerance).toBe(0);
    expect(normalizeOptions({ background: { point: { x: Number.NaN, y: 1 } } }).background.point).toBeNull();
    expect(normalizeOptions({ background: 5 as never }).background).toEqual(DEFAULT_OPTIONS.background);
  });

  it('keeps at most LIMITS.backgroundColors colours', () => {
    const colors = Array.from({ length: 20 }, (_, i) => [i, 0, 0] as [number, number, number]);
    expect(normalizeOptions({ background: { colors } }).background.colors).toEqual(colors.slice(0, LIMITS.backgroundColors));
  });

  it('is idempotent and survives JSON', () => {
    const once = normalizeOptions({
      background: {
        mode: 'point',
        point: { x: 3.7, y: 9 },
        colors: [
          [1, 2, 3],
          [1, 2, 3],
        ],
        tolerance: 7.4,
        connectedOnly: false,
      },
    });
    expect(normalizeOptions(once)).toEqual(once);
    expect(JSON.parse(JSON.stringify(once))).toEqual(once);
    expect(normalizeOptions(JSON.parse(JSON.stringify(once)))).toEqual(once);
    expect(once.background).toEqual({ mode: 'point', colors: [[1, 2, 3]], point: { x: 3, y: 9 }, tolerance: 7, connectedOnly: false });
  });
});

describe('metric option', () => {
  it('defaults to redmean (unchanged behaviour)', () => {
    expect(normalizeOptions().metric).toBe('redmean');
    expect(OPTIONS_VERSION).toBe(7);
  });

  it('accepts redmean and oklab, falls back to the default for anything else', () => {
    expect(normalizeOptions({ metric: 'oklab' }).metric).toBe('oklab');
    expect(normalizeOptions({ metric: 'redmean' }).metric).toBe('redmean');
    expect(normalizeOptions({ metric: 'lab' as never }).metric).toBe('redmean');
    expect(normalizeOptions({ metric: 3 as never }).metric).toBe('redmean');
  });

  it('is absent from v1 and older v2 documents, which then render as before', () => {
    expect(normalizeOptions({ version: 1 }).metric).toBe('redmean');
    expect(normalizeOptions({ version: 2, maxColors: 4 }).metric).toBe('redmean');
  });

  it('is idempotent and survives JSON', () => {
    const o = normalizeOptions({ metric: 'oklab' });
    expect(normalizeOptions(o)).toEqual(o);
    expect(JSON.parse(JSON.stringify(o))).toEqual(o);
  });
});

describe('cleanup options (v4 -> v5 migration)', () => {
  it('adds a default group with every rule off to v4 (and older) options, keeping the rest', () => {
    const v4 = normalizeOptions({ version: 4, maxColors: 9, despeckle: true, background: { mode: 'auto' }, output: { mode: 'scale', scale: 3 } });
    expect(v4.version).toBe(7);
    expect(v4.maxColors).toBe(9);
    expect(v4.despeckle).toBe(true);
    expect(v4.background.mode).toBe('auto');
    expect(v4.output).toEqual({ mode: 'scale', scale: 3 });
    expect(v4.cleanup).toEqual({ pixelPerfect: false });
    expect(normalizeOptions({ version: 3 }).cleanup).toEqual({ pixelPerfect: false });
    expect(normalizeOptions({ version: 1 }).cleanup).toEqual({ pixelPerfect: false });
    expect(DEFAULT_OPTIONS.cleanup).toEqual({ pixelPerfect: false });
    expect(Object.isFrozen(DEFAULT_OPTIONS.cleanup)).toBe(true);
  });

  it('accepts a boolean, falls back to the default for anything else', () => {
    expect(normalizeOptions({ cleanup: { pixelPerfect: true } }).cleanup.pixelPerfect).toBe(true);
    expect(normalizeOptions({ cleanup: { pixelPerfect: 'yes' as never } }).cleanup.pixelPerfect).toBe(false);
    expect(normalizeOptions({ cleanup: 5 as never }).cleanup).toEqual({ pixelPerfect: false });
    expect(normalizeOptions({ cleanup: [true] as never }).cleanup).toEqual({ pixelPerfect: false });
    expect(normalizeOptions({ cleanup: { pixelPerfect: true, other: 1 } as never }).cleanup).toEqual({ pixelPerfect: true });
  });

  it('is idempotent, returns a fresh group and survives JSON', () => {
    const once = normalizeOptions({ cleanup: { pixelPerfect: true } });
    expect(normalizeOptions(once)).toEqual(once);
    expect(JSON.parse(JSON.stringify(once))).toEqual(once);
    expect(normalizeOptions(JSON.parse(JSON.stringify(once)))).toEqual(once);
    expect(normalizeOptions().cleanup).not.toBe(DEFAULT_OPTIONS.cleanup);
  });
});

describe('grid.wholePixels (v6 -> v7 migration)', () => {
  it('is off by default and for v6 (and older) options, which keep their fractional grid', () => {
    expect(DEFAULT_OPTIONS.grid.wholePixels).toBe(false);
    const v6 = normalizeOptions({ version: 6, pixelSize: 6.4, offsetX: 1.5, offsetY: 0.25, grid: { recompute: 'multipass' } });
    expect(v6.version).toBe(7);
    expect(v6.grid.wholePixels).toBe(false);
    expect(v6.grid.recompute).toBe('multipass');
    expect([v6.pixelSize, v6.offsetX, v6.offsetY]).toEqual([6.4, 1.5, 0.25]);
    expect(normalizeOptions({ version: 1 }).grid.wholePixels).toBe(false);
  });

  it('rounds the pixel size and the offsets when on', () => {
    const o = normalizeOptions({ pixelSize: 6.4, offsetX: 2.5, offsetY: 0.49, grid: { wholePixels: true } });
    expect([o.pixelSize, o.offsetX, o.offsetY]).toEqual([6, 3, 0]);
    // Clamped first: never below 1 px, never negative.
    const low = normalizeOptions({ pixelSize: 0.2, offsetX: -3, grid: { wholePixels: true } });
    expect([low.pixelSize, low.offsetX]).toEqual([1, 0]);
    expect(normalizeOptions({ pixelSize: 1.5, grid: { wholePixels: true } }).pixelSize).toBe(2);
  });

  it('ignores a mistyped flag', () => {
    expect(normalizeOptions({ pixelSize: 6.4, grid: { wholePixels: 'yes' as never } })).toMatchObject({ pixelSize: 6.4, grid: { wholePixels: false } });
  });

  it('is idempotent and survives JSON', () => {
    const o = normalizeOptions({ pixelSize: 7.7, offsetX: 3.2, grid: { wholePixels: true, recompute: 'multipass' } });
    expect(normalizeOptions(o)).toEqual(o);
    expect(JSON.parse(JSON.stringify(o))).toEqual(o);
  });
});
