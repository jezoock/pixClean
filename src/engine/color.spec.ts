import { describe, expect, it } from 'vitest';
import { hexToRgb, redmeanDistSq, rgbToHex } from './color';

describe('rgbToHex', () => {
  it('formats channels as an uppercase #RRGGBB string', () => {
    expect(rgbToHex(255, 0, 128)).toBe('#FF0080');
    expect(rgbToHex(0, 0, 0)).toBe('#000000');
  });

  it('clamps and rounds out-of-range channels', () => {
    expect(rgbToHex(-10, 300, 127.6)).toBe('#00FF80');
  });
});

describe('hexToRgb', () => {
  it('parses a hex colour with or without the leading #', () => {
    expect(hexToRgb('#FF0080')).toEqual([255, 0, 128]);
    expect(hexToRgb('00ff7f')).toEqual([0, 255, 127]);
  });

  it('round-trips with rgbToHex', () => {
    expect(hexToRgb(rgbToHex(12, 34, 56))).toEqual([12, 34, 56]);
  });

  it('round-trips every 8-bit grey level', () => {
    for (let v = 0; v < 256; v++) expect(hexToRgb(rgbToHex(v, v, v))).toEqual([v, v, v]);
  });
});

describe('redmeanDistSq', () => {
  it('is zero for identical colours and symmetric', () => {
    expect(redmeanDistSq(10, 20, 30, 10, 20, 30)).toBe(0);
    expect(redmeanDistSq(10, 20, 30, 200, 100, 50)).toBe(redmeanDistSq(200, 100, 50, 10, 20, 30));
  });

  it('matches the Redmean formula on a known pair', () => {
    // black vs white: rMean = 127.5 -> (2 + 127.5/256) * 255^2 + 4 * 255^2 + (2 + 127.5/256) * 255^2
    const k = 2 + 127.5 / 256;
    expect(redmeanDistSq(0, 0, 0, 255, 255, 255)).toBeCloseTo((k + 4 + k) * 255 * 255, 6);
  });

  it('weighs green differences more than blue ones near black', () => {
    expect(redmeanDistSq(0, 0, 0, 0, 10, 0)).toBeGreaterThan(redmeanDistSq(0, 0, 0, 0, 0, 10));
  });
});
