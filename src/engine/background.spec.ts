import { describe, expect, it } from 'vitest';
import { detectBackground } from './background';
import { normalizeOptions } from './options';
import { processPixelArt } from './pipeline';
import { demoSprite, diagonalGradient, makeBuffer, seededRandom, setPixel, upscale } from './test-helpers';
import type { BackgroundOptionsInput, PixelBuffer, Rgb } from './types';

type Rgba = [number, number, number, number];

const BG: Rgb = [40, 44, 70];
const SPRITE: Record<string, Rgb> = { R: [220, 40, 40], G: [40, 200, 70], Y: [240, 220, 60], K: [10, 10, 10] };

/** A logical image from rows: `.` is background (flat colour or per-cell function), other keys are sprite colours. */
function scene(rows: string[], bg: Rgb | ((x: number, y: number) => Rgba) = BG): PixelBuffer {
  const buf = makeBuffer(rows[0].length, rows.length);
  const bgAt = typeof bg === 'function' ? bg : (): Rgba => [bg[0], bg[1], bg[2], 255];
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      const c = SPRITE[ch];
      setPixel(buf, x, y, c ? [c[0], c[1], c[2], 255] : bgAt(x, y));
    }),
  );
  return buf;
}

const run = (src: PixelBuffer, background: BackgroundOptionsInput, extra: Record<string, unknown> = {}) =>
  processPixelArt(src, { pixelSize: 1, maxColors: 8, ...extra, background });

const transparentCount = (r: { indices: Int16Array }) => r.indices.filter(i => i < 0).length;
const paletteHexes = (r: { palette: { rgb: Rgb }[] }) => r.palette.map(p => p.rgb.join(','));

const SPRITE_ROWS = [
  '............',
  '............',
  '...RRRRRR...',
  '...RGGGGR...',
  '...RGYYGR...',
  '...RGYYGR...',
  '...RGGGGR...',
  '...RRRRRR...',
  '............',
  '............',
  '............',
  '............',
];
const SPRITE_CELLS = 6 * 6;

describe('background removal: off', () => {
  it('is the default and changes nothing', () => {
    const src = scene(SPRITE_ROWS);
    const base = processPixelArt(src, { pixelSize: 1, maxColors: 8 });
    const off = run(src, { mode: 'off' });
    expect(off).toEqual(base);
    expect(base.background.count).toBe(0);
    expect(base.background.mask).toEqual(new Uint8Array(144));
    expect(base.background.colors).toEqual([]);
    expect(base.palette.some(p => p.rgb.join(',') === BG.join(','))).toBe(true);
  });
});

describe('background removal: auto', () => {
  it('removes a flat background, keeps it out of the palette and reports the mask', () => {
    const src = scene(SPRITE_ROWS);
    const r = run(src, { mode: 'auto' });
    expect(r.background.count).toBe(144 - SPRITE_CELLS);
    expect(transparentCount(r)).toBe(144 - SPRITE_CELLS);
    expect(r.background.mask.reduce((a, b) => a + b, 0)).toBe(r.background.count);
    expect(r.background.colors).toEqual([BG]);
    expect(paletteHexes(r).sort()).toEqual(['220,40,40', '240,220,60', '40,200,70']);
    // the mask is exactly the non-sprite cells, and the output is transparent there
    SPRITE_ROWS.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        const i = y * 12 + x;
        expect(r.background.mask[i]).toBe(ch === '.' ? 1 : 0);
        expect(r.image.data[i * 4 + 3]).toBe(ch === '.' ? 0 : 255);
        if (ch === '.') expect(Array.from(r.image.data.slice(i * 4, i * 4 + 4))).toEqual([0, 0, 0, 0]);
      }),
    );
  });

  it('does not spend palette slots on the background', () => {
    const src = scene(SPRITE_ROWS);
    const without = run(src, { mode: 'off' }, { maxColors: 3 });
    const withBg = run(src, { mode: 'auto' }, { maxColors: 3 });
    expect(without.palette.length).toBe(3);
    expect(paletteHexes(without).sort()).not.toEqual(['220,40,40', '240,220,60', '40,200,70']); // the background took a slot
    expect(withBg.palette.length).toBe(3);
    expect(paletteHexes(withBg).sort()).toEqual(['220,40,40', '240,220,60', '40,200,70']);
    expect(withBg.palette.reduce((n, p) => n + p.count, 0)).toBe(SPRITE_CELLS);
  });

  it('removes a smooth gradient background (following it, not matching one colour)', () => {
    const grad = diagonalGradient(12, 12, [20, 30, 60], [90, 70, 130]); // ~13 levels per cell diagonally
    const src = scene(SPRITE_ROWS, grad);
    const r = run(src, { mode: 'auto', tolerance: 16 });
    expect(r.background.count).toBe(144 - SPRITE_CELLS);
    expect(paletteHexes(r).sort()).toEqual(['220,40,40', '240,220,60', '40,200,70']);
    expect(r.background.colors.length).toBeGreaterThan(1);
    expect(r.background.colors.length).toBeLessThanOrEqual(8);
  });

  it('keeps a sprite that touches the border, and removes background on both sides of it', () => {
    // a bar crossing the whole image splits the background into two regions, each touching the border
    const rows = Array.from({ length: 12 }, (_, y) => (y < 8 ? '.....RR.....' : '.....RR.....'));
    rows[5] = '..GGGGRRGGG.';
    const src = scene(rows);
    const r = run(src, { mode: 'auto' });
    const spriteCells = rows.join('').replace(/\./g, '').length;
    expect(r.background.count).toBe(144 - spriteCells);
    rows.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        expect(r.indices[y * 12 + x] < 0).toBe(ch === '.');
      }),
    );
    expect(paletteHexes(r).sort()).toEqual(['220,40,40', '40,200,70']);
  });

  it('keeps a sprite on a gradient that touches the border', () => {
    const grad = diagonalGradient(12, 12, [20, 30, 60], [90, 70, 130]);
    const rows = SPRITE_ROWS.map(row => row);
    rows[11] = 'RRRRRR......';
    rows[10] = 'RGGGGR......';
    const src = scene(rows, grad);
    const r = run(src, { mode: 'auto', tolerance: 16 });
    const spriteCells = rows.join('').replace(/\./g, '').length;
    expect(r.background.count).toBe(144 - spriteCells);
    expect(r.indices[11 * 12]).toBeGreaterThanOrEqual(0);
    expect(r.indices[11 * 12 + 11]).toBe(-1);
  });

  it('keeps interior holes of the background colour when connected only, removes them when global', () => {
    const ring = [
      '............',
      '..RRRRRRRR..',
      '..RGGGGGGR..',
      '..RG....GR..',
      '..RG....GR..',
      '..RGGGGGGR..',
      '..RRRRRRRR..',
      '............',
      '............',
      '............',
      '............',
      '............',
    ];
    const src = scene(ring);
    const hole = [3 * 12 + 4, 3 * 12 + 5, 3 * 12 + 6, 3 * 12 + 7, 4 * 12 + 4, 4 * 12 + 5, 4 * 12 + 6, 4 * 12 + 7];
    const spriteCells = ring.join('').replace(/\./g, '').length;

    const connected = run(src, { mode: 'auto', connectedOnly: true });
    expect(connected.background.count).toBe(144 - spriteCells - hole.length);
    for (const i of hole) {
      expect(connected.indices[i]).toBeGreaterThanOrEqual(0);
      expect(connected.background.mask[i]).toBe(0);
    }
    expect(paletteHexes(connected)).toContain(BG.join(',')); // the hole still uses a slot

    const global = run(src, { mode: 'auto', connectedOnly: false });
    expect(global.background.count).toBe(144 - spriteCells);
    for (const i of hole) expect(global.indices[i]).toBe(-1);
    expect(paletteHexes(global)).not.toContain(BG.join(','));
  });

  it('respects the tolerance on a noisy background', () => {
    const rand = seededRandom(7);
    const noisy = scene(SPRITE_ROWS, () => [BG[0] + Math.round((rand() * 2 - 1) * 5), BG[1] + Math.round((rand() * 2 - 1) * 5), BG[2] + Math.round((rand() * 2 - 1) * 5), 255]);
    const wide = run(noisy, { mode: 'auto', tolerance: 12 });
    expect(wide.background.count).toBe(144 - SPRITE_CELLS);
    const tight = run(noisy, { mode: 'auto', tolerance: 0 });
    expect(tight.background.count).toBeLessThan(144 - SPRITE_CELLS);
  });

  it('does not remove sprite colours that are farther from the background than the tolerance', () => {
    const rows = [...SPRITE_ROWS];
    rows[2] = '...KKKKKK...'; // very dark outline on a dark background
    const src = scene(rows, [20, 22, 30]);
    const r = run(src, { mode: 'auto', tolerance: 16 });
    expect(r.indices[2 * 12 + 3]).toBeGreaterThanOrEqual(0);
    expect(r.background.count).toBe(144 - SPRITE_CELLS);
  });

  it('leaves already transparent cells alone and does not count them', () => {
    const src = scene(SPRITE_ROWS);
    setPixel(src, 0, 0, [0, 0, 0, 0]);
    setPixel(src, 5, 11, [9, 9, 9, 0]);
    const r = run(src, { mode: 'auto' });
    expect(r.background.count).toBe(144 - SPRITE_CELLS - 2);
    expect(r.background.mask[0]).toBe(0);
    expect(transparentCount(r)).toBe(144 - SPRITE_CELLS);
  });

  it('removes nothing when the image is empty or has no background colour on its border', () => {
    expect(run(makeBuffer(6, 6), { mode: 'auto' }).background.count).toBe(0);
    // every border cell is a different colour: no dominant background
    const rand = seededRandom(3);
    const src = makeBuffer(10, 10);
    for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) setPixel(src, x, y, [Math.floor(rand() * 256), Math.floor(rand() * 256), Math.floor(rand() * 256), 255]);
    expect(run(src, { mode: 'auto', tolerance: 4 }).background.count).toBeLessThan(10);
  });

  it('works on one-cell wide and tiny grids', () => {
    expect(run(makeBuffer(1, 5, [1, 2, 3, 255]), { mode: 'auto' }).background.count).toBe(5);
    expect(run(makeBuffer(1, 1, [1, 2, 3, 255]), { mode: 'auto' }).background.count).toBe(1);
    expect(run(makeBuffer(2, 2, [1, 2, 3, 255]), { mode: 'auto' }).background.count).toBe(4);
  });

  it('is deterministic and does not mutate its inputs', () => {
    const src = scene(SPRITE_ROWS, diagonalGradient(12, 12, [20, 30, 60], [90, 70, 130]));
    const before = src.data.slice();
    const options = { mode: 'auto' as const, tolerance: 16 };
    const a = run(src, options);
    const b = run(src, options);
    expect(src.data).toEqual(before);
    expect(b).toEqual(a);
    expect(b.background.mask).not.toBe(a.background.mask);
  });

  it('returns plain, structured-cloneable data', () => {
    const r = run(scene(SPRITE_ROWS), { mode: 'auto' });
    expect(structuredClone(r)).toEqual(r);
  });
});

describe('background removal: explicit colours', () => {
  it('removes cells near the given colours that connect to the border', () => {
    const src = scene(SPRITE_ROWS);
    const r = run(src, { mode: 'color', colors: [BG], tolerance: 0 });
    expect(r.background.count).toBe(144 - SPRITE_CELLS);
    expect(r.background.colors).toEqual([BG]);
  });

  it('removes nothing when the colours are not on the border, or none is given', () => {
    const src = scene(SPRITE_ROWS);
    expect(run(src, { mode: 'color', colors: [[1, 1, 1]], tolerance: 10 }).background.count).toBe(0);
    expect(run(src, { mode: 'color', colors: [], tolerance: 10 }).background.count).toBe(0);
    expect(run(src, { mode: 'color', colors: [[BG[0] + 5, BG[1], BG[2]]], tolerance: 4 }).background.count).toBe(0);
    expect(run(src, { mode: 'color', colors: [[BG[0] + 5, BG[1], BG[2]]], tolerance: 5 }).background.count).toBe(144 - SPRITE_CELLS);
  });

  it('handles several background colours (a two-tone background)', () => {
    const two = scene(SPRITE_ROWS, (x): Rgba => (x < 6 ? [BG[0], BG[1], BG[2], 255] : [150, 150, 150, 255]));
    const both = run(two, { mode: 'color', colors: [BG, [150, 150, 150]], tolerance: 0 });
    expect(both.background.count).toBe(144 - SPRITE_CELLS);
    const one = run(two, { mode: 'color', colors: [BG], tolerance: 0 });
    expect(one.background.count).toBe(72 - 18);
  });

  it('can take every matching cell, even disconnected from the border', () => {
    const rows = ['............', '..RRRRRRRR..', '..R......R..', '..R......R..', '..RRRRRRRR..', '............'];
    const src = scene(rows);
    expect(run(src, { mode: 'color', colors: [BG], tolerance: 0, connectedOnly: true }).background.count).toBe(72 - 20 - 12);
    expect(run(src, { mode: 'color', colors: [BG], tolerance: 0, connectedOnly: false }).background.count).toBe(72 - 20);
  });
});

describe('background removal: picked point', () => {
  it('takes the colour at a source point, mapped through the grid', () => {
    // 4 source pixels per cell, phase (2, 1): the point (2 + 4 * 5 + 1, 1 + 4 * 4 + 1) is in cell (5, 4), a yellow one
    const logical = scene(SPRITE_ROWS);
    const src = upscale(logical, 4, 2, 1, 3);
    for (let i = 0; i < src.width * src.height; i++) if (src.data[i * 4 + 3] === 0) src.data.set([BG[0], BG[1], BG[2], 255], i * 4);
    const grid = { pixelSize: 4, offsetX: 2, offsetY: 1, maxColors: 8 };
    const onBg = processPixelArt(src, { ...grid, background: { mode: 'point', point: { x: 3, y: 3 }, tolerance: 4 } });
    expect(onBg.background.count).toBe(144 - SPRITE_CELLS);
    expect(onBg.background.colors).toEqual([BG]);
    const onSprite = processPixelArt(src, { ...grid, background: { mode: 'point', point: { x: 2 + 4 * 5 + 1, y: 1 + 4 * 4 + 1 }, tolerance: 4 } });
    expect(onSprite.background.count).toBe(4); // the yellow 2x2 core
    expect(onSprite.background.colors).toEqual([[240, 220, 60]]);
  });

  it('removes nothing without a point, and clamps a point outside the image to the nearest cell', () => {
    const src = scene(SPRITE_ROWS);
    expect(run(src, { mode: 'point', tolerance: 4 }).background.count).toBe(0);
    expect(run(src, { mode: 'point', point: { x: 5000, y: 5000 }, tolerance: 4 }).background.count).toBe(144 - SPRITE_CELLS);
  });

  it('follows a gradient from the picked cell, and with connectedOnly: false takes every cell near its colour', () => {
    const grad = diagonalGradient(12, 12, [20, 30, 60], [90, 70, 130]);
    const src = scene(SPRITE_ROWS, grad);
    const follow = run(src, { mode: 'point', point: { x: 0, y: 0 }, tolerance: 16 });
    expect(follow.background.count).toBe(144 - SPRITE_CELLS);
    const everywhere = run(src, { mode: 'point', point: { x: 0, y: 0 }, tolerance: 16, connectedOnly: false });
    expect(everywhere.background.count).toBeLessThan(144 - SPRITE_CELLS);
    expect(everywhere.background.count).toBeGreaterThan(0);
  });

  it('does nothing when the picked cell is already transparent', () => {
    const src = scene(SPRITE_ROWS);
    setPixel(src, 0, 0, [0, 0, 0, 0]);
    expect(run(src, { mode: 'point', point: { x: 0, y: 0 }, tolerance: 4 }).background.count).toBe(0);
  });
});

describe('background removal: pipeline integration', () => {
  it('composes with the host palette, despeckle and edits', () => {
    const src = scene(SPRITE_ROWS);
    const host = run(src, { mode: 'auto' }, { palette: { source: 'host', hostColors: [[220, 40, 40], [40, 200, 70], [240, 220, 60], BG] } });
    expect(host.palette.map(p => p.rgb.join(',')).sort()).toEqual(['220,40,40', '240,220,60', '40,200,70']);
    const despeckled = run(src, { mode: 'auto' }, { despeckle: true });
    expect(despeckled.background.count).toBe(144 - SPRITE_CELLS);
  });

  it('removes the gradient background of the demo sprite when the tolerance is tight enough', () => {
    const sprite = demoSprite();
    const grid = { pixelSize: 8, offsetX: 3, offsetY: 2, maxColors: 12 };
    const off = processPixelArt(sprite, grid);
    const on = processPixelArt(sprite, { ...grid, background: { mode: 'auto', tolerance: 3 } });
    expect(on.background.count).toBeGreaterThan(0);
    expect(on.palette.length).toBeLessThanOrEqual(off.palette.length);
    expect(on.indices[0]).toBe(-1);
    expect(on.indices[on.gridWidth * 14 + 14]).toBeGreaterThanOrEqual(0); // the potion's body survives
  });

  it('detectBackground can be used on a sampled grid directly', () => {
    const grid = { pixelSize: 1, offsetX: 0, offsetY: 0 };
    const sampled = scene(SPRITE_ROWS).data;
    const result = detectBackground(sampled, 12, 12, normalizeOptions({ background: { mode: 'auto' } }).background, grid);
    expect(result.count).toBe(144 - SPRITE_CELLS);
    expect(sampled[3]).toBe(255); // not mutated
  });
});
