import { describe, expect, it } from 'vitest';
import { DEFAULT_OPTIONS, LIMITS, normalizeOptions } from './options';
import type { EngineOptionsInput } from './types';

describe('normalizeOptions', () => {
  it('fills every default and stamps version 1', () => {
    const o = normalizeOptions();
    expect(o).toEqual(DEFAULT_OPTIONS);
    expect(o.version).toBe(1);
    expect(normalizeOptions({})).toEqual(o);
    expect(normalizeOptions(null)).toEqual(o);
  });

  it('returns a fresh object each time (defaults cannot be mutated through results)', () => {
    const a = normalizeOptions();
    a.paletteOverrides.push({ index: 0, rgb: [1, 2, 3] });
    expect(normalizeOptions().paletteOverrides).toEqual([]);
    expect(DEFAULT_OPTIONS.paletteOverrides).toEqual([]);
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
      paletteOverrides: [{ index: 1, rgb: [1, 2, 3] }],
    };
    expect(normalizeOptions(input)).toEqual({ version: 1, ...input });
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
    } as unknown as EngineOptionsInput;
    expect(normalizeOptions(garbage)).toEqual(DEFAULT_OPTIONS);
  });

  it('ignores any incoming version and always emits 1', () => {
    expect(normalizeOptions({ version: 99 }).version).toBe(1);
  });

  it('is idempotent', () => {
    const once = normalizeOptions({ pixelSize: 3.3, maxColors: 1000, paletteOverrides: [{ index: 2, rgb: [300, -1, 7.6] }] });
    expect(normalizeOptions(once)).toEqual(once);
  });

  it('does not mutate its input', () => {
    const input: EngineOptionsInput = { maxColors: 1000, paletteOverrides: [{ index: 0, rgb: [999, 0, 0] }] };
    const snapshot = JSON.stringify(input);
    normalizeOptions(input);
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});

describe('palette overrides normalisation', () => {
  it('keeps the last override per index (like repeated Map.set) and sorts by index', () => {
    const o = normalizeOptions({
      paletteOverrides: [
        { index: 3, rgb: [3, 3, 3] },
        { index: 1, rgb: [1, 1, 1] },
        { index: 3, rgb: [9, 9, 9] },
      ],
    });
    expect(o.paletteOverrides).toEqual([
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
    expect(o.paletteOverrides).toEqual([{ index: 2, rgb: [255, 0, 128] }]);
  });
});

describe('serialisation', () => {
  it('survives a JSON round trip unchanged', () => {
    const o = normalizeOptions({ pixelSize: 6, samplingMode: 'average', despeckle: true, paletteOverrides: [{ index: 0, rgb: [10, 20, 30] }] });
    expect(JSON.parse(JSON.stringify(o))).toEqual(o);
    expect(normalizeOptions(JSON.parse(JSON.stringify(o)))).toEqual(o);
  });

  it('contains only JSON primitives, arrays and plain objects (no Map/Set/typed arrays)', () => {
    const check = (v: unknown): void => {
      if (Array.isArray(v)) return v.forEach(check);
      if (v !== null && typeof v === 'object') {
        expect(Object.getPrototypeOf(v)).toBe(Object.prototype);
        return Object.values(v).forEach(check);
      }
      expect(['string', 'number', 'boolean']).toContain(typeof v);
    };
    check(normalizeOptions({ paletteOverrides: [{ index: 0, rgb: [1, 2, 3] }] }));
  });

  it('also survives structuredClone (what postMessage uses)', () => {
    const o = normalizeOptions({ paletteOverrides: [{ index: 0, rgb: [1, 2, 3] }] });
    expect(structuredClone(o)).toEqual(o);
  });
});
