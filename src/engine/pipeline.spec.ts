import { describe, expect, it } from 'vitest';
import { processPixelArt } from './pipeline';
import { fromRows, getPixel, makeBuffer, seededRandom, setPixel, upscale } from './test-helpers';
import type { PixelBuffer, ProcessResult, Rgb } from './types';

const PALETTE: Record<string, Rgb> = { R: [200, 30, 30], G: [30, 180, 60], B: [40, 60, 220], Y: [240, 220, 40] };

// 8x8 logical sprite: 4 colours, transparent corners/areas ('.').
const ROWS = ['RRGGBB..', 'RGGBBY..', 'GGBBYYRR', 'GBBYYRRG', '..YYRRGG', '..RRGGBB', 'RRGGBBYY', 'RGBYRGBY'];
const LOGICAL = fromRows(ROWS, PALETTE);
const SCALE = 8;
const OFFSET_X = 3;
const OFFSET_Y = 2;

const options = { pixelSize: SCALE, offsetX: OFFSET_X, offsetY: OFFSET_Y, maxColors: 4 };

/** Colour (or null for transparent) of logical pixel (x, y) in a result. */
function colourAt(r: ProcessResult, x: number, y: number): Rgb | null {
  const idx = r.indices[y * r.gridWidth + x];
  return idx < 0 ? null : r.palette[idx].rgb;
}

function expectMatchesLogical(r: ProcessResult): void {
  expect(r.gridWidth).toBe(8);
  expect(r.gridHeight).toBe(8);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const key = ROWS[y][x];
      expect(colourAt(r, x, y), `pixel ${x},${y}`).toEqual(key === '.' ? null : PALETTE[key]);
    }
  }
}

/** Add reproducible per-pixel noise (+-4 per channel) to opaque pixels, plus a few mixels. */
function corrupt(src: PixelBuffer): PixelBuffer {
  const rand = seededRandom(1234);
  const out = { ...src, data: src.data.slice() };
  for (let i = 0; i < out.width * out.height; i++) {
    if (out.data[i * 4 + 3] === 0) continue;
    for (let c = 0; c < 3; c++) out.data[i * 4 + c] += Math.round((rand() - 0.5) * 8);
  }
  // 2x2 stray blobs inside cells (minority of each 8x8 cell, 4/64 pixels)
  for (const [lx, ly, rgb] of [
    [1, 1, [255, 255, 255]],
    [5, 2, [0, 0, 0]],
    [3, 6, [255, 0, 255]],
  ] as [number, number, Rgb][]) {
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) setPixel(out, OFFSET_X + lx * SCALE + 2 + dx, OFFSET_Y + ly * SCALE + 2 + dy, [...rgb, 255]);
  }
  return out;
}

describe('processPixelArt end to end', () => {
  const source = upscale(LOGICAL, SCALE, OFFSET_X, OFFSET_Y, 5);

  it('rebuilds the logical sprite from an upscaled, offset image (known grid and phase)', () => {
    const r = processPixelArt(source, options);
    expectMatchesLogical(r);
    expect(r.palette).toHaveLength(4);
    expect(r.palette.reduce((n, p) => n + p.count, 0)).toBe(ROWS.join('').replace(/\./g, '').length);
  });

  it('gets the phase right: the wrong offset gives a different result', () => {
    const wrong = processPixelArt(source, { ...options, offsetX: 0, offsetY: 0 });
    expect(Array.from(wrong.indices)).not.toEqual(Array.from(processPixelArt(source, options).indices));
  });

  it.each(['mode', 'center', 'median', 'average'] as const)('%s sampling is exact on noise-free cells', samplingMode => {
    expectMatchesLogical(processPixelArt(source, { ...options, samplingMode }));
  });

  it('cleans noise and mixels with mode/median sampling', () => {
    const noisy = corrupt(source);
    expect(Array.from(noisy.data)).not.toEqual(Array.from(source.data));
    for (const samplingMode of ['mode', 'median'] as const) {
      const r = processPixelArt(noisy, { ...options, samplingMode });
      // noise shifts centroids by a few levels: compare indices against the clean reference
      const clean = processPixelArt(source, { ...options, samplingMode });
      expect(Array.from(r.indices), samplingMode).toEqual(Array.from(clean.indices));
      expect(r.palette).toHaveLength(4);
    }
  });

  it('marks transparent logical pixels as -1 and writes alpha 0 for them', () => {
    const r = processPixelArt(source, options);
    const i = 0 * r.gridWidth + 7; // '.' in the first row
    expect(r.indices[i]).toBe(-1);
    expect(getPixel(r.image, 7, 0)[3]).toBe(0);
    expect(getPixel(r.image, 0, 0)).toEqual([...colourAt(r, 0, 0)!, 255]);
  });

  it('orders the palette by descending frequency and keeps indices consistent with the image', () => {
    const r = processPixelArt(source, options);
    for (let i = 1; i < r.palette.length; i++) expect(r.palette[i - 1].count).toBeGreaterThanOrEqual(r.palette[i].count);
    r.palette.forEach((p, i) => {
      expect(p.index).toBe(i);
      expect(p.hex).toMatch(/^#[0-9A-F]{6}$/);
    });
    for (let y = 0; y < r.gridHeight; y++) {
      for (let x = 0; x < r.gridWidth; x++) {
        const c = colourAt(r, x, y);
        expect(getPixel(r.image, x, y).slice(0, 3)).toEqual(c ?? [0, 0, 0]);
      }
    }
  });

  it('respects maxColors', () => {
    const r = processPixelArt(source, { ...options, maxColors: 2 });
    expect(r.palette).toHaveLength(2);
    expect(Math.max(...r.indices)).toBe(1);
  });

  it('applies an edit to the output palette and image, by stable id', () => {
    const base = processPixelArt(source, options);
    const target = base.palette[0];
    const r = processPixelArt(source, { ...options, palette: { edits: [{ id: target.id, anchor: target.baseRgb, rgb: [1, 2, 3] }] } });
    expect(r.palette[0]).toMatchObject({ id: target.id, rgb: [1, 2, 3], hex: '#010203', baseRgb: target.baseRgb, edited: true });
    expect(r.palette[1]).toEqual(base.palette[1]);
    expect(Array.from(r.indices)).toEqual(Array.from(base.indices));
    const first = Array.from(r.indices).indexOf(0);
    expect(r.image.data.slice(first * 4, first * 4 + 4)).toEqual(Uint8ClampedArray.of(1, 2, 3, 255));
  });

  it('still applies v1 rank-based overrides (migrated options)', () => {
    const base = processPixelArt(source, options);
    const r = processPixelArt(source, { version: 1, ...options, paletteOverrides: [{ index: 0, rgb: [1, 2, 3] }] });
    expect(r.palette[0]).toMatchObject({ id: base.palette[0].id, rgb: [1, 2, 3], edited: true });
    expect(Array.from(r.indices)).toEqual(Array.from(base.indices));
  });

  it('despeckles isolated logical pixels when enabled', () => {
    const logical = fromRows(['GGGGG', 'GGGGG', 'GGRGG', 'GGGGG', 'GGGGG'], PALETTE);
    const src = upscale(logical, 4, 0, 0);
    const off = processPixelArt(src, { pixelSize: 4, maxColors: 2, despeckle: false });
    const on = processPixelArt(src, { pixelSize: 4, maxColors: 2, despeckle: true });
    expect(off.palette).toHaveLength(2);
    expect(on.palette).toHaveLength(1);
    expect(on.palette[0].rgb).toEqual(PALETTE.G);
  });

  it('is pure and deterministic: same input, same output, source untouched', () => {
    const noisy = corrupt(source);
    const before = noisy.data.slice();
    const a = processPixelArt(noisy, { ...options, despeckle: true });
    const b = processPixelArt(noisy, { ...options, despeckle: true });
    expect(noisy.data).toEqual(before);
    expect(b).toEqual(a);
    expect(b.image.data).not.toBe(a.image.data);
  });

  it('accepts options that went through JSON and applies defaults for missing ones', () => {
    const viaJson = JSON.parse(JSON.stringify({ version: 5, ...options, samplingMode: 'median' }));
    expect(processPixelArt(source, viaJson)).toEqual(processPixelArt(source, { ...options, samplingMode: 'median' }));
    const fallback = processPixelArt(source); // pixelSize 1 default: 1:1 passthrough
    expect(fallback.gridWidth).toBe(source.width);
    expect(fallback.gridHeight).toBe(source.height);
  });

  it('returns plain, structured-cloneable data', () => {
    const r = processPixelArt(source, options);
    const clone = structuredClone(r);
    expect(clone).toEqual(r);
    expect(r.image.data.length).toBe(r.gridWidth * r.gridHeight * 4);
    expect(r.indices.length).toBe(r.gridWidth * r.gridHeight);
  });

  it('handles degenerate inputs without throwing', () => {
    const empty = processPixelArt(makeBuffer(4, 4), { pixelSize: 2 });
    expect(empty.palette).toEqual([]);
    expect(empty.unmatchedEdits).toEqual([]);
    expect(Array.from(empty.indices)).toEqual([-1, -1, -1, -1]);

    const tiny = processPixelArt(makeBuffer(1, 1, [9, 9, 9, 255]), { pixelSize: 8, offsetX: 40 });
    expect(tiny.gridWidth).toBe(1);
    expect(tiny.gridHeight).toBe(1);
  });
});

describe('metric option', () => {
  const HOST: [number, number, number][] = [
    [0, 0, 255],
    [0, 128, 0],
    [128, 128, 128],
  ];
  const navy = fromRows(['N'], { N: [0, 0, 60] });
  const run = (metric?: 'redmean' | 'oklab') => processPixelArt(navy, { metric, palette: { source: 'host', hostColors: HOST } });

  it('maps to the nearest host colour under each metric', () => {
    expect(run('redmean').palette[0].rgb).toEqual([0, 128, 0]);
    expect(run('oklab').palette[0].rgb).toEqual([0, 0, 255]);
  });

  it('defaults to redmean', () => {
    expect(run().palette[0].rgb).toEqual(run('redmean').palette[0].rgb);
  });

  it('is deterministic with both metrics on the auto palette', () => {
    const rand = seededRandom(3);
    const img = makeBuffer(24, 24, [0, 0, 0, 255]);
    for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) setPixel(img, x, y, [Math.floor(rand() * 256), Math.floor(rand() * 256), Math.floor(rand() * 256), 255]);
    for (const metric of ['redmean', 'oklab'] as const) {
      const a = processPixelArt(img, { metric, maxColors: 6 });
      const b = processPixelArt(img, { metric, maxColors: 6 });
      expect(a).toEqual(b);
      expect(a.palette.length).toBeLessThanOrEqual(6);
    }
  });
});
