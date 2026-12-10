import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_OPTIONS, addPaletteColor, normalizeOptions } from '../../engine';
import type { GridDetection } from '../../engine';
import {
  applyGridPatch,
  debounce,
  detectionToPatch,
  formatColorList,
  gridFieldValue,
  parseColorList,
  patchKey,
  pickGridPatch,
  summarizeDetection,
  summarizeMultipass,
  toleranceOfPercent,
  tolerancePercent,
} from './settings-state';
import { dragHasFiles, firstImageFile, optionsForNewImage } from './import-state';
import { getTranslator } from '../../i18n';

const fr = getTranslator('fr');
const en = getTranslator('en');

const detection: GridDetection = { pixelSize: 8, pixelSizeX: 8, pixelSizeY: 8, offsetX: 3, offsetY: 2, confidence: 0.923 };

describe('applyGridPatch', () => {
  it('applies the grid keys and clamps them', () => {
    const next = applyGridPatch(normalizeOptions(), { pixelSize: 8, offsetX: -5, alphaThreshold: 999, samplingMode: 'median', despeckle: true });
    expect(next).toMatchObject({ pixelSize: 8, offsetX: 0, alphaThreshold: 255, samplingMode: 'median', despeckle: true });
  });

  it('falls back to the default for unusable values', () => {
    const next = applyGridPatch(normalizeOptions({ pixelSize: 4 }), { pixelSize: Number.NaN, samplingMode: 'nope' });
    expect(next.pixelSize).toBe(DEFAULT_OPTIONS.pixelSize);
    expect(next.samplingMode).toBe(DEFAULT_OPTIONS.samplingMode);
  });

  it('never wipes the palette edits, whatever the change (and ignores a palette in the patch)', () => {
    const base = normalizeOptions({ maxColors: 6 });
    const edited = addPaletteColor(base, [10, 20, 30]).options;
    expect(edited.palette.edits.length).toBeGreaterThan(0);
    for (const patch of [{ pixelSize: 2 }, { offsetX: 1, offsetY: 1 }, { samplingMode: 'center' }, { alphaThreshold: 10 }, { despeckle: true }, detectionToPatch(detection)]) {
      expect(applyGridPatch(edited, patch).palette).toEqual(edited.palette);
    }
    expect(applyGridPatch(edited, { palette: { edits: [] } }).palette).toEqual(edited.palette);
    expect(applyGridPatch(edited, { maxColors: 3 }).maxColors).toBe(edited.maxColors);
  });

  it('is idempotent and does not mutate its input', () => {
    const base = normalizeOptions();
    const snapshot = JSON.stringify(base);
    const once = applyGridPatch(base, { pixelSize: 3.5 });
    expect(JSON.stringify(base)).toBe(snapshot);
    expect(applyGridPatch(once, { pixelSize: 3.5 })).toEqual(once);
  });
});

describe('pickGridPatch', () => {
  it('keeps only the grid keys', () => {
    expect(pickGridPatch({ pixelSize: 2, palette: {}, maxColors: 4, version: 9, offsetY: undefined })).toEqual({ pixelSize: 2 });
  });
});

describe('detection', () => {
  it('turns a detection into a grid patch', () => {
    expect(detectionToPatch(detection)).toEqual({ pixelSize: 8, offsetX: 3, offsetY: 2 });
  });

  it('summarizes size, offset and confidence in French', () => {
    expect(summarizeDetection(detection, fr)).toEqual({ grid: 'Taille 8 px · décalage 3 / 2', confidence: 'Confiance 92\u00a0%', low: false });
    expect(summarizeDetection({ ...detection, pixelSize: 7.5, confidence: 0.3 }, fr)).toMatchObject({ grid: 'Taille 7,5 px · décalage 3 / 2', low: true });
    expect(summarizeDetection({ ...detection, pixelSize: 7.5 }, en)).toMatchObject({ grid: 'Size 7.5 px · offset 3 / 2', confidence: 'Confidence 92%' });
  });
});

describe('debounce', () => {
  it('runs the last call once after the delay, and can be cancelled', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const debounced = debounce(fn, 100);
    debounced(1);
    debounced(2);
    vi.advanceTimersByTime(99);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledOnce();
    expect(fn).toHaveBeenCalledWith(2);
    debounced(3);
    debounced.cancel();
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});

describe('import helpers', () => {
  const file = (type: string) => ({ type }) as File;

  it('picks the first image of a list of files', () => {
    expect(firstImageFile([file('text/plain'), file('image/png'), file('image/gif')])?.type).toBe('image/png');
    expect(firstImageFile([file('text/plain')])).toBeUndefined();
    expect(firstImageFile(null)).toBeUndefined();
  });

  it('accepts only drags that carry files', () => {
    expect(dragHasFiles(['text/plain', 'Files'])).toBe(true);
    expect(dragHasFiles(['text/uri-list'])).toBe(false);
    expect(dragHasFiles(undefined)).toBe(false);
  });

  it('drops the palette edits of the previous image but keeps the other options', () => {
    const edited = addPaletteColor(normalizeOptions({ pixelSize: 8, maxColors: 5, palette: { source: 'seeded', hostColors: [[1, 2, 3]] } }), [9, 9, 9]).options;
    const next = optionsForNewImage(edited);
    expect(next.palette.edits).toEqual([]);
    expect(next).toMatchObject({ pixelSize: 8, maxColors: 5 });
    expect(next.palette).toMatchObject({ source: 'seeded', hostColors: edited.palette.hostColors });
  });
});

describe('background, metric and output patches', () => {
  it('merges the given background and output keys and keeps the others', () => {
    const base = applyGridPatch(normalizeOptions(), { background: { mode: 'point', point: { x: 4, y: 5 }, tolerance: 30 } });
    const next = applyGridPatch(base, { background: { connectedOnly: false }, output: { mode: 'scale', scale: 4 }, metric: 'oklab' });
    expect(next.background).toMatchObject({ mode: 'point', point: { x: 4, y: 5 }, tolerance: 30, connectedOnly: false });
    expect(next.output).toEqual({ mode: 'scale', scale: 4 });
    expect(next.metric).toBe('oklab');
  });

  it('clamps and ignores unusable values', () => {
    const next = applyGridPatch(normalizeOptions(), { background: { mode: 'nope' as never, tolerance: 999 }, output: { scale: 1000 }, metric: 'x' as never });
    expect(next.background.mode).toBe('off');
    expect(next.background.tolerance).toBe(255);
    expect(next.output.scale).toBe(64);
    expect(next.metric).toBe('redmean');
    expect(pickGridPatch({ background: 'x', output: [1] })).toEqual({});
  });
});

describe('background colour list', () => {
  it('parses hex colours separated by spaces, commas or semicolons', () => {
    expect(parseColorList('#ff0000, 00ff00;#00f')).toEqual([
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
    ]);
    expect(parseColorList('')).toEqual([]);
    expect(parseColorList('#ff0000 nope')).toBeNull();
    expect(formatColorList(parseColorList('#FF0000 #0f0') ?? [])).toBe('#FF0000, #00FF00');
  });
});

describe('cleanup patch', () => {
  it('sets pixelPerfect and keeps the rest', () => {
    const next = applyGridPatch(normalizeOptions({ maxColors: 5 }), { cleanup: { pixelPerfect: true } });
    expect(next.cleanup.pixelPerfect).toBe(true);
    expect(next.maxColors).toBe(5);
    expect(applyGridPatch(next, { cleanup: { pixelPerfect: 'x' as never } }).cleanup.pixelPerfect).toBe(false);
  });
});

describe('grid group patch (multi-pass, whole pixels)', () => {
  it('merges the recompute and the multi-pass keys and keeps the others', () => {
    const base = applyGridPatch(normalizeOptions(), { grid: { recompute: 'multipass', multipass: { adapt: 'cells', maxPasses: 9 } } });
    expect(base.grid).toEqual({ recompute: 'multipass', wholePixels: false, multipass: { adapt: 'cells', tolerance: 0.95, maxPasses: 9, extra: 'keep-all' } });
    const next = applyGridPatch(base, { grid: { multipass: { tolerance: 0.8 } } });
    expect(next.grid).toEqual({ ...base.grid, multipass: { ...base.grid.multipass, tolerance: 0.8 } });
    expect(applyGridPatch(next, { grid: { recompute: 'uniform' } }).grid.multipass).toEqual(next.grid.multipass);
  });

  it('clamps and ignores unusable values', () => {
    const next = applyGridPatch(normalizeOptions(), { grid: { recompute: 'magic' as never, multipass: { tolerance: 3, maxPasses: 0.4, extra: 'pad' as never } } });
    expect(next.grid).toEqual({ recompute: 'uniform', wholePixels: false, multipass: { adapt: 'lines', tolerance: 1, maxPasses: 1, extra: 'keep-all' } });
    expect(pickGridPatch({ grid: 'x' })).toEqual({});
    expect(applyGridPatch(next, { grid: { multipass: 'x' as never } }).grid).toEqual(next.grid);
  });

  it('rounds the current size and offsets when whole pixels are switched on, and keeps them when switched off', () => {
    const fractional = normalizeOptions({ pixelSize: 6.4, offsetX: 2.5, offsetY: 1.2 });
    const on = applyGridPatch(fractional, { grid: { wholePixels: true } });
    expect([on.pixelSize, on.offsetX, on.offsetY]).toEqual([6, 3, 1]);
    const off = applyGridPatch(on, { grid: { wholePixels: false } });
    expect([off.pixelSize, off.offsetX, off.offsetY]).toEqual([6, 3, 1]);
    // Off again, fractions are allowed.
    expect(applyGridPatch(off, { pixelSize: 6.4 }).pixelSize).toBe(6.4);
  });

  it('rounds typed values and detections while whole pixels are on', () => {
    const on = applyGridPatch(normalizeOptions(), { grid: { wholePixels: true } });
    expect(applyGridPatch(on, { pixelSize: 7.6, offsetX: 0.4 })).toMatchObject({ pixelSize: 8, offsetX: 0 });
    const detected: GridDetection = { pixelSize: 6.4, pixelSizeX: 6.4, pixelSizeY: 6.4, offsetX: 3.6, offsetY: 1.5, confidence: 0.8 };
    expect(applyGridPatch(on, detectionToPatch(detected))).toMatchObject({ pixelSize: 6, offsetX: 4, offsetY: 2 });
    expect(applyGridPatch(normalizeOptions(), detectionToPatch(detected))).toMatchObject({ pixelSize: 6.4, offsetX: 3.6, offsetY: 1.5 });
    expect(summarizeDetection(detected, en, true).grid).toBe('Size 6 px · offset 4 / 2');
    expect(summarizeDetection(detected, fr).grid).toBe('Taille 6,4 px · décalage 3,6 / 1,5');
  });

  it('gives the value a grid field holds', () => {
    expect(gridFieldValue(6.4, true)).toBe(6);
    expect(gridFieldValue(6.5, true)).toBe(7);
    expect(gridFieldValue(6.4, false)).toBe(6.4);
  });

  it('converts the tolerance to and from the percentage of its slider', () => {
    expect(tolerancePercent(0.95)).toBe(95);
    expect(tolerancePercent(0.5)).toBe(50);
    expect(tolerancePercent(0.8749)).toBe(87);
    expect(toleranceOfPercent(80)).toBe(0.8);
    expect(applyGridPatch(normalizeOptions(), { grid: { multipass: { tolerance: toleranceOfPercent(73) } } }).grid.multipass.tolerance).toBe(0.73);
  });
});

describe('patchKey', () => {
  it('names every changed setting, nested ones as paths, sorted', () => {
    expect(patchKey({ pixelSize: 3 })).toBe('pixelSize');
    expect(patchKey({ offsetY: 1, offsetX: 2 })).toBe('offsetX,offsetY');
    expect(patchKey({ grid: { multipass: { tolerance: 0.9 } } })).toBe('grid.multipass.tolerance');
    expect(patchKey({ grid: { recompute: 'multipass' } })).toBe('grid.recompute');
    expect(patchKey({ background: { tolerance: 4 } })).toBe('background.tolerance');
    expect(patchKey({ background: { colors: [[1, 2, 3]] } })).toBe('background.colors');
    // Two different settings of the same group do not share a key (they are two steps of the history).
    expect(patchKey({ grid: { multipass: { tolerance: 0.9 } } })).not.toBe(patchKey({ grid: { multipass: { maxPasses: 3 } } }));
  });
});

describe('summarizeMultipass', () => {
  const geometry = {
    kind: 'lines' as const,
    xs: [0, 5, 11, 18],
    ys: [0, 6, 13],
    cells: null,
    insertedColumns: [] as number[],
    insertedRows: [] as number[],
    passes: 3,
    uncleanCells: 0,
  };

  it('says nothing for a uniform grid or without a result', () => {
    expect(summarizeMultipass(undefined, en)).toBeNull();
    expect(summarizeMultipass({ gridWidth: 3, gridHeight: 2, grid: { ...geometry, kind: 'uniform', passes: 0, uncleanCells: null } }, en)).toBeNull();
  });

  it('reports the passes, the mixed cells, the size and the inserted columns and rows, in both languages', () => {
    expect(summarizeMultipass({ gridWidth: 3, gridHeight: 2, grid: geometry }, en)).toEqual({
      passes: '3 passes',
      unclean: 'No mixed cell',
      size: 'Grid 3 × 2',
      inserted: null,
      warn: false,
    });
    const mixed = { gridWidth: 4, gridHeight: 3, grid: { ...geometry, passes: 1, uncleanCells: 2, insertedColumns: [2], insertedRows: [0, 1] } };
    expect(summarizeMultipass(mixed, en)).toEqual({
      passes: '1 pass',
      unclean: '2 cells still mixed',
      size: 'Grid 4 × 3',
      inserted: '1 column inserted · 2 rows inserted',
      warn: true,
    });
    expect(summarizeMultipass(mixed, fr)).toEqual({
      passes: '1 passe',
      unclean: '2 cellules encore mélangées',
      size: 'Grille 4 × 3',
      inserted: '1 colonne insérée · 2 lignes insérées',
      warn: true,
    });
    expect(summarizeMultipass({ ...mixed, grid: { ...mixed.grid, uncleanCells: 1, insertedColumns: [], insertedRows: [3] } }, fr)).toMatchObject({
      unclean: '1 cellule encore mélangée',
      inserted: '1 ligne insérée',
    });
  });
});
