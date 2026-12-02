import { describe, expect, it } from 'vitest';
import { applyDespeckle } from './despeckle';

const grid = (rows: number[][]) => Int16Array.from(rows.flat());

describe('applyDespeckle', () => {
  it('replaces an isolated pixel surrounded by one colour', () => {
    const out = applyDespeckle(
      grid([
        [0, 0, 0],
        [0, 1, 0],
        [0, 0, 0],
      ]),
      3,
      3,
    );
    expect(Array.from(out)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('replaces when three of four neighbours agree', () => {
    const out = applyDespeckle(
      grid([
        [2, 0, 2],
        [0, 1, 0],
        [2, 0, 2],
      ]),
      3,
      3,
    );
    expect(out[4]).toBe(0);
  });

  it('keeps the pixel when neighbours are split (no 3-of-4 majority)', () => {
    const input = grid([
      [2, 0, 2],
      [3, 1, 0],
      [2, 3, 2],
    ]);
    // neighbours N=0 W=3 E=0 S=3 -> best count 2 < 3
    expect(applyDespeckle(input, 3, 3)[4]).toBe(1);
  });

  it('keeps pixels that match at least one cardinal neighbour', () => {
    const input = grid([
      [0, 0, 0],
      [0, 1, 1],
      [0, 0, 0],
    ]);
    expect(Array.from(applyDespeckle(input, 3, 3))).toEqual(Array.from(input));
  });

  it('can despeckle onto transparent (-1) neighbours', () => {
    const out = applyDespeckle(
      grid([
        [-1, -1, -1],
        [-1, 0, -1],
        [-1, -1, -1],
      ]),
      3,
      3,
    );
    expect(out[4]).toBe(-1);
  });

  it('leaves the border untouched and does not mutate the input', () => {
    const input = grid([
      [1, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ]);
    const copy = input.slice();
    const out = applyDespeckle(input, 3, 3);
    expect(out[0]).toBe(1);
    expect(input).toEqual(copy);
    expect(out).not.toBe(input);
  });

  it('is a no-op on images smaller than 3x3', () => {
    const input = grid([
      [0, 1],
      [1, 0],
    ]);
    expect(Array.from(applyDespeckle(input, 2, 2))).toEqual([0, 1, 1, 0]);
  });
});
