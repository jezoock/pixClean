import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_OPTIONS, addPaletteColor, normalizeOptions } from '../../engine';
import type { GridDetection } from '../../engine';
import { applyGridPatch, debounce, detectionToPatch, formatColorList, parseColorList, pickGridPatch, summarizeDetection } from './settings-state';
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
