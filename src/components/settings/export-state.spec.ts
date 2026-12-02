import { describe, expect, it } from 'vitest';
import { parsePalette, processPixelArt } from '../../engine';
import type { PixelBuffer } from '../../engine';
import { buildExportFile, encodeResultPng, normalizeScale } from './export-state';

const source = (): PixelBuffer => {
  const data = new Uint8ClampedArray(4 * 4 * 4);
  for (let i = 0; i < 16; i++) data.set(i < 8 ? [255, 0, 0, 255] : i < 14 ? [0, 0, 255, 255] : [0, 0, 0, 0], i * 4);
  return { width: 4, height: 4, data };
};
const result = processPixelArt(source(), { maxColors: 4 });
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const dimensions = (png: Uint8Array) => {
  const view = new DataView(png.buffer, png.byteOffset);
  return [view.getUint32(16), view.getUint32(20), png[24], png[25]];
};

describe('normalizeScale', () => {
  it('gives an integer within 1..32', () => {
    expect([normalizeScale(0), normalizeScale(2.6), normalizeScale(99), normalizeScale('4'), normalizeScale('x'), normalizeScale(Number.NaN)]).toEqual([1, 3, 32, 4, 1, 1]);
  });
});

describe('PNG export', () => {
  it('encodes an indexed PNG (colour type 3) scaled by the factor', () => {
    const png = encodeResultPng(result, { scale: 3, png: 'indexed' });
    expect(Array.from(png.subarray(0, 8))).toEqual(PNG_SIGNATURE);
    const [width, height, , colorType] = dimensions(png);
    expect([width, height, colorType]).toEqual([result.gridWidth * 3, result.gridHeight * 3, 3]);
  });

  it('encodes an RGBA PNG (colour type 6)', () => {
    const [width, , depth, colorType] = dimensions(encodeResultPng(result, { scale: 1, png: 'rgba' }));
    expect([width, depth, colorType]).toEqual([result.gridWidth, 8, 6]);
  });
});

describe('buildExportFile', () => {
  it('names and types the PNG file, with the scale in its name', () => {
    const file = buildExportFile(result, 'png', { scale: 4, png: 'rgba' });
    expect(file).toMatchObject({ kind: 'png', filename: 'pixelclean@4x.png', mime: 'image/png' });
    expect(file.blob.size).toBe((file.data as Uint8Array).length);
    expect(buildExportFile(result, 'png', { scale: 1, png: 'rgba' }).filename).toBe('pixelclean.png');
  });

  it.each(['gpl', 'hex', 'pal'] as const)('writes the palette as .%s with the palette colours, in order', format => {
    const file = buildExportFile(result, format, { scale: 1, png: 'indexed' });
    expect(file.filename).toBe(`pixelclean.${format}`);
    expect(parsePalette(format, file.data as string).colors).toEqual(result.palette.map(entry => entry.rgb));
  });
});
