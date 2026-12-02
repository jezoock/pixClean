import { describe, expect, it } from 'vitest';
import { DEFAULT_METRIC, rgbDistSq } from './color-metric';
import { normalizeOptions } from './options';
import { addPaletteColor, anchorLegacyOverrides, deletePaletteColor, lockPaletteColor, mergePaletteColors, setPaletteColor } from './palette-edits';
import { processPixelArt } from './pipeline';
import { fromRows, makeBuffer, seededRandom, setPixel, upscale } from './test-helpers';
import type { EngineOptionsInput, PaletteEntry, PixelBuffer, ProcessResult, Rgb } from './types';

// Six well-separated colours with distinct counts (12, 10, 8, 6, 4, 2) and 6 transparent cells, shuffled on an 8x6 grid.
const COLOURS: Record<string, Rgb> = {
  A: [200, 30, 30],
  B: [30, 180, 60],
  C: [40, 60, 220],
  D: [240, 220, 40],
  E: [20, 20, 20],
  F: [250, 250, 250],
};
const KEYS = (() => {
  const keys = [...'A'.repeat(12), ...'B'.repeat(10), ...'C'.repeat(8), ...'D'.repeat(6), ...'E'.repeat(4), ...'F'.repeat(2), ...'.'.repeat(6)];
  const rand = seededRandom(99);
  for (let i = keys.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [keys[i], keys[j]] = [keys[j], keys[i]];
  }
  return keys;
})();
const W = 8;
const H = 6;
const ROWS = Array.from({ length: H }, (_, y) => KEYS.slice(y * W, y * W + W).join(''));
const LOGICAL = fromRows(ROWS, COLOURS);
const SCALE = 4;

/** The logical image upscaled 4x with reproducible +-6 noise on every source pixel (so sampling settings shift the centroids). */
const NOISY: PixelBuffer = (() => {
  const out = upscale(LOGICAL, SCALE, 0, 0);
  const rand = seededRandom(7);
  for (let i = 0; i < out.width * out.height; i++) {
    if (out.data[i * 4 + 3] === 0) continue;
    for (let c = 0; c < 3; c++) out.data[i * 4 + c] += Math.round((rand() - 0.5) * 12);
  }
  return out;
})();

const BASE: EngineOptionsInput = { pixelSize: SCALE, samplingMode: 'average', maxColors: 6 };

const byId = (r: ProcessResult, id: string): PaletteEntry | undefined => r.palette.find(p => p.id === id);
const nearestTo = (r: ProcessResult, rgb: Rgb): PaletteEntry =>
  [...r.palette].sort((a, b) => rgbDistSq(DEFAULT_METRIC, a.baseRgb, rgb) - rgbDistSq(DEFAULT_METRIC, b.baseRgb, rgb))[0];
/** Ids of the entries used by the cells of one logical colour (at the given grid scale relative to the logical image). */
function idsOfKey(r: ProcessResult, key: string, factor = 1): Set<string> {
  const ids = new Set<string>();
  for (let y = 0; y < r.gridHeight; y++) {
    for (let x = 0; x < r.gridWidth; x++) {
      if (ROWS[Math.floor(y / factor)][Math.floor(x / factor)] !== key) continue;
      const idx = r.indices[y * r.gridWidth + x];
      ids.add(idx < 0 ? '(transparent)' : r.palette[idx].id);
    }
  }
  return ids;
}
const run = (opts: EngineOptionsInput, previous?: PaletteEntry[]) => processPixelArt(NOISY, opts, { previousPalette: previous });

describe('palette entries (auto source)', () => {
  it('recovers the six colours with fresh ids c1..c6 in frequency order and clean flags', () => {
    const r = run(BASE);
    expect(r.palette.map(p => p.id)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
    expect(r.palette.map(p => p.count)).toEqual([12, 10, 8, 6, 4, 2]);
    expect(r.unmatchedEdits).toEqual([]);
    for (const [i, p] of r.palette.entries()) {
      expect(p).toMatchObject({ index: i, source: 'auto', locked: false, edited: false });
      expect(p.rgb).toEqual(p.baseRgb);
      expect(rgbDistSq(DEFAULT_METRIC, p.rgb, COLOURS['ABCDEF'[i]])).toBeLessThan(100);
    }
    expect([...idsOfKey(r, 'A')]).toEqual(['c1']);
    expect([...idsOfKey(r, '.')]).toEqual(['(transparent)']);
  });

  it('is deterministic, and the order of the edits in the options does not matter', () => {
    const r = run(BASE);
    const e1 = { id: 'x', anchor: r.palette[0].baseRgb, rgb: [1, 2, 3] as Rgb };
    const e2 = { id: 'y', anchor: r.palette[1].baseRgb, deleted: true };
    const a = run({ ...BASE, palette: { edits: [e1, e2] } });
    expect(run({ ...BASE, palette: { edits: [e2, e1] } })).toEqual(a);
    expect(run({ ...BASE, palette: { edits: [e1, e2] } })).toEqual(a);
  });

  it('carries ids over from previousPalette by colour without changing any colour or index', () => {
    const first = run(BASE);
    const renamed = first.palette.map((p, i) => ({ ...p, id: `prev-${i}` }));
    const r = run({ ...BASE, pixelSize: 2 }, renamed);
    const plain = run({ ...BASE, pixelSize: 2 });
    expect(r.palette.map(p => p.id)).toEqual(['prev-0', 'prev-1', 'prev-2', 'prev-3', 'prev-4', 'prev-5']);
    expect(Array.from(r.indices)).toEqual(Array.from(plain.indices));
    expect(r.palette.map(p => p.rgb)).toEqual(plain.palette.map(p => p.rgb));
  });

  it('gives new clusters fresh ids that never reuse a previous id, and only carries ids over within the match threshold', () => {
    const first = run({ ...BASE, maxColors: 3 });
    const r = run({ ...BASE, maxColors: 6 }, first.palette);
    const ids = r.palette.map(p => p.id);
    expect(new Set(ids).size).toBe(6);
    const carried = r.palette.filter(p => first.palette.some(q => q.id === p.id));
    expect(carried.length).toBeGreaterThan(0);
    for (const p of carried) expect(rgbDistSq(DEFAULT_METRIC, p.baseRgb, byId(first, p.id)!.baseRgb)).toBeLessThanOrEqual(DEFAULT_METRIC.matchThresholdSq);
    for (const p of r.palette.filter(p => !carried.includes(p))) expect(first.palette.map(q => q.id)).not.toContain(p.id);
  });

  it('ignores malformed previous entries', () => {
    const bogus = [null, { id: 5, rgb: [1, 2, 3] }, { id: 'z', rgb: 'red' }, { id: '', rgb: [0, 0, 0] }] as unknown as PaletteEntry[];
    expect(run(BASE, bogus)).toEqual(run(BASE));
  });
});

describe('edits keep their entry across recomputes', () => {
  const first = run(BASE);
  const green = nearestTo(first, COLOURS.B);
  const edited = setPaletteColor(BASE, green, [255, 0, 255]);

  it('recolours the entry and nothing else: same clustering, same indices', () => {
    const r = run(edited);
    const e = byId(r, green.id)!;
    expect(e).toMatchObject({ rgb: [255, 0, 255], hex: '#FF00FF', edited: true, locked: false, baseRgb: green.baseRgb, count: 10 });
    expect(Array.from(r.indices)).toEqual(Array.from(first.indices));
    expect(r.palette.filter(p => p.id !== green.id)).toEqual(first.palette.filter(p => p.id !== green.id));
    const cell = KEYS.indexOf('B');
    expect(Array.from(r.image.data.slice(cell * 4, cell * 4 + 4))).toEqual([255, 0, 255, 255]);
  });

  it.each([
    ['pixelSize 2', { pixelSize: 2 }, 2],
    ['median sampling', { samplingMode: 'median' as const }, 1],
    ['maxColors 8', { maxColors: 8 }, 1],
    ['maxColors 5', { maxColors: 5 }, 1],
    ['maxColors 16 + despeckle', { maxColors: 16, despeckle: true }, 1],
  ])('survives %s', (_, change, factor) => {
    const r = run({ ...edited, ...change });
    const e = byId(r, green.id)!;
    expect(e).toBeDefined();
    expect(e.rgb).toEqual([255, 0, 255]);
    expect(rgbDistSq(DEFAULT_METRIC, e.baseRgb, green.baseRgb)).toBeLessThanOrEqual(DEFAULT_METRIC.matchThresholdSq);
    expect(idsOfKey(r, 'B', factor).has(green.id)).toBe(true);
    expect(r.unmatchedEdits).toEqual([]);
  });

  it('reports an edit whose colour left the image as unmatched, and applies it again when the colour comes back', () => {
    const noGreen = processPixelArt(
      upscale(
        fromRows(
          ROWS.map(row => row.replace(/B/g, 'A')),
          COLOURS,
        ),
        SCALE,
        0,
        0,
      ),
      edited,
    );
    expect(noGreen.unmatchedEdits).toEqual([green.id]);
    expect(noGreen.palette.some(p => p.edited)).toBe(false);
    expect(byId(run(edited), green.id)?.edited).toBe(true);
  });
});

describe('lock', () => {
  const first = run(BASE);
  const blue = nearestTo(first, COLOURS.C);
  const white = nearestTo(first, COLOURS.F);

  it('keeps a locked colour as a fixed centroid, whatever maxColors', () => {
    const locked = lockPaletteColor(BASE, white);
    for (const maxColors of [1, 2, 6, 12]) {
      const r = run({ ...locked, maxColors });
      const e = byId(r, white.id)!;
      expect(e, `maxColors ${maxColors}`).toMatchObject({ locked: true, rgb: white.baseRgb, baseRgb: white.baseRgb, edited: false });
      expect(r.palette.length).toBeLessThanOrEqual(Math.max(1, maxColors));
    }
    // maxColors 1: the locked colour takes the whole budget, every cell goes to it.
    expect(run({ ...locked, maxColors: 1 }).palette.map(p => p.id)).toEqual([white.id]);
  });

  it('locks at the edited colour, which then attracts cells as a centroid', () => {
    const opts = lockPaletteColor(setPaletteColor(BASE, blue, [50, 70, 200]), blue);
    const r = run(opts);
    expect(byId(r, blue.id)).toMatchObject({ rgb: [50, 70, 200], baseRgb: [50, 70, 200], locked: true, edited: true });
    expect([...idsOfKey(r, 'C')]).toEqual([blue.id]);
  });

  it('keeps a locked colour with no cell, with count 0', () => {
    const opts = { ...BASE, palette: { edits: [{ id: 'gold', anchor: [255, 200, 0] as Rgb, locked: true }] } };
    const r = processPixelArt(upscale(fromRows(['AB', 'BA'], COLOURS), 4, 0, 0), { ...opts, pixelSize: 4 });
    expect(byId(r, 'gold')).toMatchObject({ count: 0, locked: true, index: r.palette.length - 1 });
  });

  it('keeps locked and edited colours when the colour count changes', () => {
    const opts = setPaletteColor(lockPaletteColor(BASE, white), blue, [0, 0, 0]);
    for (const maxColors of [3, 4, 9]) {
      const r = run({ ...opts, maxColors });
      expect(byId(r, white.id)?.locked, `maxColors ${maxColors}`).toBe(true);
      expect(byId(r, blue.id)?.rgb, `maxColors ${maxColors}`).toEqual([0, 0, 0]);
    }
  });
});

describe('delete', () => {
  const first = run(BASE);
  const yellow = nearestTo(first, COLOURS.D);

  it('removes the entry and sends each of its cells to the nearest remaining entry', () => {
    const r = run(deletePaletteColor(BASE, yellow), first.palette); // previousPalette: unedited entries keep their ids
    expect(byId(r, yellow.id)).toBeUndefined();
    expect(r.palette).toHaveLength(5);
    expect(r.unmatchedEdits).toEqual([]);
    // Yellow (240, 220, 40) is nearest to white among the remaining colours; other cells are untouched.
    const white = nearestTo(first, COLOURS.F);
    expect([...idsOfKey(r, 'D')]).toEqual([white.id]);
    expect(byId(r, white.id)?.count).toBe(2 + 6);
    for (const key of 'ABCE') expect(idsOfKey(r, key)).toEqual(idsOfKey(first, key));
  });

  it('stays deleted after a recompute with other settings', () => {
    const r = run({ ...deletePaletteColor(BASE, yellow), pixelSize: 2, maxColors: 7 });
    expect(r.palette.some(p => rgbDistSq(DEFAULT_METRIC, p.baseRgb, COLOURS.D) < 2000)).toBe(false);
  });

  it('ignores deletions that would leave no colour at all', () => {
    let opts = normalizeOptions(BASE);
    for (const p of first.palette) opts = deletePaletteColor(opts, p);
    const r = run(opts);
    expect(r.palette.map(p => p.id)).toEqual(first.palette.map(p => p.id));
  });
});

describe('merge', () => {
  const first = run(BASE);
  const [red, green, blue] = [COLOURS.A, COLOURS.B, COLOURS.C].map(c => nearestTo(first, c));

  it('moves the cells of one entry to another, which keeps its colour', () => {
    const r = run(mergePaletteColors(BASE, blue, red));
    expect(byId(r, blue.id)).toBeUndefined();
    expect(byId(r, red.id)).toMatchObject({ rgb: red.baseRgb, count: 12 + 8 });
    expect([...idsOfKey(r, 'C')]).toEqual([red.id]);
  });

  it('survives a recompute with other settings', () => {
    const r = run({ ...mergePaletteColors(BASE, blue, red), samplingMode: 'median', pixelSize: 2 });
    expect([...idsOfKey(r, 'C', 2)]).toEqual([red.id]);
  });

  it('follows chains and ignores cycles and missing targets', () => {
    const chain = run(mergePaletteColors(mergePaletteColors(BASE, blue, green), green, red));
    expect([...idsOfKey(chain, 'C')]).toEqual([red.id]);
    expect([...idsOfKey(chain, 'B')]).toEqual([red.id]);

    const cycle = run(mergePaletteColors(mergePaletteColors(BASE, blue, green), green, blue));
    expect(cycle.palette).toHaveLength(6);

    const missing = run({ ...BASE, palette: { edits: [{ id: blue.id, anchor: blue.baseRgb, mergeInto: 'nope' }] } });
    expect(Array.from(missing.indices)).toEqual(Array.from(first.indices));
  });
});

describe('add', () => {
  it('adds a fixed user colour that takes the cells nearest to it, within the maxColors budget', () => {
    // 6 colours in the budget, one is the added colour: K-Means++ places the 5 others far from it, so the
    // near-black cells go to it.
    const { options, id } = addPaletteColor(BASE, [10, 10, 10]);
    const r = run(options);
    expect(byId(r, id)).toMatchObject({ source: 'added', rgb: [10, 10, 10], locked: false, count: 4 });
    expect([...idsOfKey(r, 'E')]).toEqual([id]);
    expect(r.palette).toHaveLength(6);
    expect(run({ ...options, maxColors: 3 }).palette).toHaveLength(3);
  });

  it('keeps an unused added colour with count 0, and deleting it removes the edit', () => {
    const { options, id } = addPaletteColor(BASE, [128, 0, 128]);
    const r = run({ ...options, maxColors: 8 });
    expect(byId(r, id)).toMatchObject({ count: 0, source: 'added' });
    const removed = deletePaletteColor(options, byId(r, id)!);
    expect(removed.palette.edits).toEqual([]);
  });
});

describe('host palette', () => {
  const HOST = [
    { id: 'ink', rgb: [0, 0, 0] as Rgb },
    { id: 'paper', rgb: [255, 255, 255] as Rgb },
    { id: 'red', rgb: [255, 0, 0] as Rgb },
    { id: 'green', rgb: [0, 200, 0] as Rgb },
    { id: 'blue', rgb: [0, 0, 255] as Rgb },
    { id: 'yellow', rgb: [255, 255, 0] as Rgb },
    { id: 'pink', rgb: [255, 150, 200] as Rgb },
  ];
  const HOST_OPTS: EngineOptionsInput = { ...BASE, palette: { source: 'host', hostColors: HOST } };
  const EXPECTED: Record<string, string> = { A: 'red', B: 'green', C: 'blue', D: 'yellow', E: 'ink', F: 'paper' };

  it('maps every cell to its nearest host colour and exposes the host ids', () => {
    const r = run(HOST_OPTS);
    for (const [key, id] of Object.entries(EXPECTED)) expect([...idsOfKey(r, key)], key).toEqual([id]);
    expect(r.palette.map(p => p.id)).toEqual(['red', 'green', 'blue', 'yellow', 'ink', 'paper']); // pink unused: omitted
    for (const p of r.palette) {
      expect(p.source).toBe('host');
      expect(p.rgb).toEqual(HOST.find(h => h.id === p.id)!.rgb);
    }
    expect(run({ ...HOST_OPTS, maxColors: 2 }).palette).toHaveLength(6); // maxColors only applies with limitHostColors
  });

  it('with limitHostColors, keeps the maxColors most used host colours (locked ones always)', () => {
    const limited = { ...HOST_OPTS, maxColors: 3, palette: { ...HOST_OPTS.palette, limitHostColors: true } };
    expect(
      run(limited)
        .palette.map(p => p.id)
        .sort(),
    ).toEqual(['blue', 'green', 'red']);
    const withLock = lockPaletteColor(limited, { id: 'paper', baseRgb: [255, 255, 255] });
    expect(
      run(withLock)
        .palette.map(p => p.id)
        .sort(),
    ).toEqual(['green', 'paper', 'red']);
    expect(run(withLock).unmatchedEdits).toEqual([]);
  });

  it('applies edits to host colours by id: recolour, delete, merge', () => {
    const r = run(setPaletteColor(HOST_OPTS, { id: 'red', baseRgb: [255, 0, 0] }, [128, 0, 0]));
    expect(byId(r, 'red')).toMatchObject({ rgb: [128, 0, 0], baseRgb: [255, 0, 0], edited: true });

    const deleted = run(deletePaletteColor(HOST_OPTS, { id: 'yellow', baseRgb: [255, 255, 0] }));
    expect(byId(deleted, 'yellow')).toBeUndefined();
    expect([...idsOfKey(deleted, 'D')]).toEqual(['pink']); // the nearest remaining host colour, even if unused before
    expect(deleted.unmatchedEdits).toEqual([]);

    const merged = run(mergePaletteColors(HOST_OPTS, { id: 'ink', baseRgb: [0, 0, 0] }, { id: 'blue', baseRgb: [0, 0, 255] }));
    expect([...idsOfKey(merged, 'E')]).toEqual(['blue']);
  });

  it('accepts added colours next to the host palette', () => {
    const { options, id } = addPaletteColor(HOST_OPTS, [210, 40, 40]);
    expect([...idsOfKey(run(options), 'A')]).toEqual([id]);
  });

  it('seeded: K-Means starts from the most used host colours and keeps their ids', () => {
    const seeded = { ...BASE, palette: { source: 'seeded' as const, hostColors: HOST } };
    const r = run(seeded);
    for (const [key, id] of Object.entries(EXPECTED)) expect([...idsOfKey(r, key)], key).toEqual([id]);
    for (const p of r.palette) {
      expect(p.source).toBe('host');
      expect(rgbDistSq(DEFAULT_METRIC, p.rgb, COLOURS[Object.keys(EXPECTED).find(k => EXPECTED[k] === p.id)!])).toBeLessThan(100); // moved to the image colour
    }
    // Fewer host colours than the budget: the rest is filled by K-Means++ (auto entries).
    const few = run({ ...seeded, maxColors: 6, palette: { source: 'seeded', hostColors: HOST.slice(0, 2) } });
    expect(
      few.palette
        .filter(p => p.source === 'host')
        .map(p => p.id)
        .sort(),
    ).toEqual(['ink', 'paper']);
    expect(few.palette.filter(p => p.source === 'auto')).toHaveLength(4);
  });

  it('seeded: a locked host colour stays put', () => {
    const seeded = { ...BASE, palette: { source: 'seeded' as const, hostColors: HOST, edits: [{ id: 'red', anchor: [255, 0, 0] as Rgb, locked: true }] } };
    expect(byId(run(seeded), 'red')).toMatchObject({ rgb: [255, 0, 0], locked: true });
  });

  it('ignores the host palette with the auto source', () => {
    const r = run({ ...BASE, palette: { source: 'auto', hostColors: HOST } });
    expect(r).toEqual(run(BASE));
  });
});

describe('v1 options (migrated rank-based overrides)', () => {
  it('render as v1 did, then become stable edits with anchorLegacyOverrides', () => {
    const v1 = { version: 1, ...BASE, paletteOverrides: [{ index: 1, rgb: [1, 2, 3] as Rgb }] };
    const r = run(v1);
    const plain = run(BASE);
    expect(r.palette[1]).toMatchObject({ id: plain.palette[1].id, rgb: [1, 2, 3], baseRgb: plain.palette[1].baseRgb, edited: true });
    expect(Array.from(r.indices)).toEqual(Array.from(plain.indices));

    const v2 = anchorLegacyOverrides(v1, r);
    expect(v2.palette.legacyOverrides).toEqual([]);
    expect(v2.palette.edits).toEqual([{ id: plain.palette[1].id, anchor: plain.palette[1].baseRgb, rgb: [1, 2, 3], locked: false, deleted: false, mergeInto: null, added: false }]);
    expect(run(v2)).toEqual(r);
    // Now stable: the same colour keeps the override when the ranks change.
    const after = run({ ...v2, maxColors: 9, pixelSize: 2 });
    expect(nearestTo(after, plain.palette[1].baseRgb).rgb).toEqual([1, 2, 3]);
  });
});

describe('degenerate inputs', () => {
  it('handles an empty image with every source and edit kind', () => {
    const empty = makeBuffer(4, 4);
    const edits = [
      { id: 'a', anchor: [1, 1, 1] as Rgb, locked: true },
      { id: 'b', anchor: [2, 2, 2] as Rgb },
    ];
    for (const source of ['auto', 'host', 'seeded'] as const) {
      const r = processPixelArt(empty, { pixelSize: 2, palette: { source, hostColors: [[0, 0, 0]], edits } });
      expect(r.palette.map(p => p.id)).toEqual(['a']);
      expect(r.unmatchedEdits).toEqual(['b']);
      expect(Array.from(r.indices)).toEqual([-1, -1, -1, -1]);
    }
  });

  it('keeps every fixed colour even beyond maxColors', () => {
    const buf = makeBuffer(2, 1, [9, 9, 9, 255]);
    setPixel(buf, 1, 0, [200, 10, 10, 255]);
    const edits = ['x', 'y', 'z'].map((id, i) => ({ id, anchor: [i * 80, 0, 0] as Rgb, added: true }));
    expect(
      processPixelArt(buf, { maxColors: 1, palette: { edits } })
        .palette.map(p => p.id)
        .sort(),
    ).toEqual(['x', 'y', 'z']);
  });
});
