import { describe, expect, it } from 'vitest';
import { hexToRgb, rgbToHex } from './pixel-engine';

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
});
