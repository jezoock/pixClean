import { describe, expect, it } from 'vitest';
import { PIXEL_PERFECT_MAX_PASSES, applyCleanup, applyPixelPerfect } from './cleanup';
import { processPixelArt } from './pipeline';
import { fromRows, seededRandom } from './test-helpers';

/** ASCII fixture: `.` is transparent (-1), a digit is that palette index. */
function parse(rows: string[]): { cells: Int16Array; width: number; height: number } {
  const width = rows[0].length;
  const cells = new Int16Array(width * rows.length);
  rows.forEach((row, y) => [...row].forEach((ch, x) => (cells[y * width + x] = ch === '.' ? -1 : Number(ch))));
  return { cells, width, height: rows.length };
}

function format(cells: Int16Array, width: number): string[] {
  const rows: string[] = [];
  for (let y = 0; y < cells.length / width; y++) {
    rows.push(Array.from(cells.subarray(y * width, (y + 1) * width), v => (v < 0 ? '.' : String(v))).join(''));
  }
  return rows;
}

const clean = (rows: string[]): string[] => {
  const { cells, width, height } = parse(rows);
  return format(applyPixelPerfect(cells, width, height), width);
};

/** Rows of the fixture turned 90 degrees clockwise (to check every rule in every orientation). */
const rotate = (rows: string[]): string[] =>
  Array.from(rows[0], (_, x) =>
    rows
      .map(row => row[x])
      .reverse()
      .join(''),
  );

/** Cells with an orthogonal neighbour of their colour both horizontally and vertically. */
const lCorners = (rows: string[]): number => {
  let n = 0;
  const at = (x: number, y: number) => rows[y]?.[x];
  rows.forEach((row, y) =>
    [...row].forEach((c, x) => {
      if (c !== '.' && (at(x - 1, y) === c || at(x + 1, y) === c) && (at(x, y - 1) === c || at(x, y + 1) === c)) n++;
    }),
  );
  return n;
};

const unchanged = (rows: string[]) => {
  let r = rows;
  for (let i = 0; i < 4; i++, r = rotate(r)) expect(clean(r)).toEqual(r);
};

describe('applyPixelPerfect: L corners', () => {
  it('turns a doubled 45-degree staircase into a clean diagonal', () => {
    expect(clean(['1.....', '11....', '.11...', '..11..', '...11.', '....11'])).toEqual(['1.....', '.1....', '..1...', '...1..', '....1.', '.....1']);
  });

  it('cleans the staircase in every orientation (raster order may pick a different end cell)', () => {
    let input = ['1.....', '11....', '.11...', '..11..', '...11.', '....11'];
    for (let i = 0; i < 4; i++, input = rotate(input)) {
      const out = clean(input);
      expect(lCorners(out)).toBe(0);
      expect(out.join('').split('1').length - 1).toBeLessThanOrEqual(7);
      expect(out.join('').split('1').length - 1).toBeGreaterThanOrEqual(6);
    }
  });

  it('removes the doubled corners of a shallow line, keeping its runs', () => {
    expect(clean(['111.....', '..111...', '....111.'])).toEqual(['11......', '..11....', '....111.']);
  });

  it('drops a single L corner in a line and keeps the line connected', () => {
    expect(clean(['1.......', '.1......', '.11.....', '...1....', '....1...'])).toEqual(['1.......', '.1......', '..1.....', '...1....', '....1...']);
  });

  it('gives the removed corner the colour of its neighbourhood', () => {
    // Outline 1 over a fill 2: the corner bulges into the fill, so it takes the fill colour.
    expect(clean(['1.....', '.1....', '.11...', '2221..', '22221.'])).toEqual(['1.....', '.1....', '.21...', '2221..', '22221.']);
    // Corner sticking out into a transparent area becomes transparent.
    expect(clean(['....1', '...1.', '..11.', '.1...', '1....'])).toEqual(['....1', '...1.', '..1..', '.1...', '1....']);
  });
});

describe('applyPixelPerfect: bumps', () => {
  it('moves a single-cell bump back into a straight line, in every orientation', () => {
    let input = ['....1....', '1111.1111', '.........'];
    let expected = ['.........', '111111111', '.........'];
    for (let i = 0; i < 4; i++) {
      expect(clean(input)).toEqual(expected);
      input = rotate(input);
      expected = rotate(expected);
    }
  });

  it('gives the vacated cell the colour around it (here transparent) and fills the gap with the line colour', () => {
    expect(clean(['....1....', '1111211111'.slice(0, 9), '222222222'])).toEqual(['.........', '111111111', '222222222']);
  });

  it('leaves bumps on short or bent lines alone', () => {
    unchanged(['..1..', '.1.1.', '.....']); // arms of one cell: a chevron, not a straight line
    unchanged(['...11...', '111..111', '........']); // a bump two cells wide is a shape, not a jaggy
    unchanged(['....1....', '1111.1111', '....1....']); // filling the gap would join the bump on the other side
  });
});

describe('applyPixelPerfect: what it never touches', () => {
  it('keeps lines 2 px thick', () => {
    unchanged(['11......', '111.....', '.111....', '..111...', '...111..', '....11..']);
    unchanged(['11111111', '11111111', '........']);
  });

  it('keeps fills, including their stepped edges', () => {
    unchanged(['..1111..', '.111111.', '11111111', '11111111', '.111111.', '..1111..']);
    unchanged(['1.......', '11......', '111.....', '1111....']);
  });

  it('keeps isolated pixels, highlights and tiny shapes', () => {
    unchanged(['.....', '.1...', '...2.', '.....']);
    unchanged(['22222', '22122', '22222']); // eye highlight inside a fill
    unchanged(['.....', '.11..', '.1...', '.....']); // a standalone 3-cell L
    unchanged(['.......', '.1.....', '.1111..', '.......']); // a 1-cell serif on a line
  });

  it('keeps deliberate right angles', () => {
    unchanged(['11111', '1...1', '1...1', '11111']);
    unchanged(['1111...', '...1...', '...1111']);
  });

  it('keeps clean diagonals and transparent areas', () => {
    unchanged(['1....', '.1...', '..1..', '...1.', '....1']);
    unchanged(['.....', '.....']);
  });
});

describe('applyPixelPerfect: contract', () => {
  const fixtures = [
    ['1.....', '11....', '.11...', '..11..', '...11.', '....11'],
    ['111.....', '..111...', '....111.'],
    ['....1....', '1111.1111', '222222222'],
    ['1.....', '.1....', '.11...', '2221..', '22221.'],
  ];

  it('is idempotent (its output is a fixed point)', () => {
    for (const rows of fixtures) {
      const once = clean(rows);
      expect(clean(once)).toEqual(once);
    }
  });

  it('is idempotent and deterministic on noisy grids', () => {
    const rand = seededRandom(7);
    for (let n = 0; n < 20; n++) {
      const width = 24;
      const height = 18;
      const cells = Int16Array.from({ length: width * height }, () => {
        const r = rand();
        return r < 0.45 ? -1 : r < 0.8 ? 0 : r < 0.95 ? 1 : 2;
      });
      const once = applyPixelPerfect(cells, width, height);
      expect(applyPixelPerfect(once, width, height)).toEqual(once);
      expect(applyPixelPerfect(cells, width, height)).toEqual(once);
    }
  });

  it('never creates a colour that was not around and never mutates its input', () => {
    const { cells, width, height } = parse(fixtures[3]);
    const copy = cells.slice();
    const out = applyPixelPerfect(cells, width, height);
    expect(cells).toEqual(copy);
    expect(out).not.toBe(cells);
    expect(new Set(out)).toEqual(new Set([...copy]));
  });

  it('handles tiny grids', () => {
    expect(clean(['1'])).toEqual(['1']);
    expect(clean(['11', '1.'])).toEqual(['11', '1.']);
    expect(PIXEL_PERFECT_MAX_PASSES).toBeGreaterThan(1);
  });

  it('applyCleanup only runs the enabled rules', () => {
    const { cells, width, height } = parse(fixtures[0]);
    expect(applyCleanup(cells, width, height, { pixelPerfect: false })).toBe(cells);
    expect(applyCleanup(cells, width, height, { pixelPerfect: true })).toEqual(applyPixelPerfect(cells, width, height));
  });
});

describe('pipeline integration', () => {
  const ink: [number, number, number] = [20, 20, 30];
  const skin: [number, number, number] = [240, 200, 160];
  const art = fromRows(['k.....', 'kk....', '.kk...', '..kk..', '...kk.', '....kk'], { k: ink, s: skin });

  it('is off by default (output unchanged)', () => {
    const off = processPixelArt(art, { maxColors: 4 });
    const explicitOff = processPixelArt(art, { maxColors: 4, cleanup: { pixelPerfect: false } });
    expect(explicitOff.indices).toEqual(off.indices);
    expect(Array.from(off.indices).filter(v => v >= 0)).toHaveLength(11);
  });

  it('cleans the index grid, the image and the counts when enabled', () => {
    const on = processPixelArt(art, { maxColors: 4, cleanup: { pixelPerfect: true } });
    expect(format(on.indices, on.gridWidth)).toEqual(['0.....', '.0....', '..0...', '...0..', '....0.', '.....0']);
    expect(on.palette[0].count).toBe(6);
    expect(on.image.data[(1 * 6 + 0) * 4 + 3]).toBe(0); // removed corner is transparent in the image too
  });
});
