import { describe, expect, it } from 'vitest';
import type { Rgb } from '../types';
import { formatGpl, formatHex, formatJascPal, formatPalette, parseGpl, parseHex, parseJascPal, parsePalette } from './palette-formats';

const colors: Rgb[] = [
  [0, 0, 0],
  [255, 255, 255],
  [18, 52, 86],
  [255, 0, 128],
];

describe('palette formats', () => {
  it('round-trips GPL with names', () => {
    const names = ['black', undefined, 'navy blue', 'hot pink'];
    const text = formatGpl(colors, { names, name: 'My Pal' });
    expect(text.startsWith('GIMP Palette\nName: My Pal\n')).toBe(true);
    expect(parseGpl(text)).toEqual({ colors, names, name: 'My Pal' });
  });

  it('round-trips hex, JASC and via the generic helpers', () => {
    expect(formatHex(colors)).toBe('000000\nffffff\n123456\nff0080\n');
    expect(parseHex(formatHex(colors)).colors).toEqual(colors);
    expect(formatJascPal(colors)).toBe('JASC-PAL\r\n0100\r\n4\r\n0 0 0\r\n255 255 255\r\n18 52 86\r\n255 0 128\r\n');
    expect(parseJascPal(formatJascPal(colors)).colors).toEqual(colors);
    for (const f of ['gpl', 'hex', 'pal'] as const) expect(parsePalette(f, formatPalette(f, colors)).colors).toEqual(colors);
  });

  it('handles empty palettes', () => {
    expect(parseHex(formatHex([])).colors).toEqual([]);
    expect(parseJascPal(formatJascPal([])).colors).toEqual([]);
    expect(parseGpl(formatGpl([])).colors).toEqual([]);
  });

  it('GPL parser tolerates CRLF, BOM, comments, blank lines and junk', () => {
    const text = '﻿\r\nGIMP Palette\r\n# comment\r\nName: X\r\nColumns: 4\r\n\r\n  1   2   3\tOne\r\n10 20 30\r\nnot a color\r\n';
    expect(parseGpl(text)).toEqual({
      colors: [
        [1, 2, 3],
        [10, 20, 30],
      ],
      names: ['One', undefined],
      name: 'X',
    });
  });

  it('hex parser tolerates #, case, shorthand, comments, CRLF and blank lines', () => {
    const text = '; header\r\n\r\n#FF0000\r\n00ff00\r\n  0000FF  \r\n# a comment\r\n// other\r\nf0f\r\n';
    expect(parseHex(text).colors).toEqual([
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [255, 0, 255],
    ]);
  });

  it('JASC parser tolerates LF, blank lines, comments and extra trailing lines', () => {
    const text = 'JASC-PAL\n0100\n\n2\n; c\n1 2 3\n\n4 5 6\n7 8 9\n';
    expect(parseJascPal(text).colors).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ]);
  });

  it('rejects wrong headers', () => {
    expect(() => parseGpl('hello')).toThrow();
    expect(() => parseJascPal('JASC-PAL\n0200\n0\n')).toThrow();
    expect(() => parseJascPal('nope')).toThrow();
  });

  it('clamps and rounds out-of-range values when writing', () => {
    expect(formatHex([[300, -5, 127.6]])).toBe('ff0080\n');
  });
});
