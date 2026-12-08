import { describe, expect, it } from 'vitest';
import { normalizeOptions, processPixelArt } from '../../engine';
import { applyDetail, gridOfInput, initialOptions, resultDetail, sameOptions } from './editor-state';
import { copyPixelBuffer, describeImageInput, isPixelBufferLike } from './image-input';

describe('initialOptions', () => {
  it('starts from the defaults, with the host palette as the source', () => {
    expect(initialOptions(undefined, undefined)).toEqual(normalizeOptions());
    const options = initialOptions(undefined, ['#ff0000', { id: 'ink', rgb: [1, 2, 3] }]);
    expect(options.palette.source).toBe('host');
    expect(options.palette.hostColors).toEqual([
      { id: 'host-0', rgb: [255, 0, 0] },
      { id: 'ink', rgb: [1, 2, 3] },
    ]);
  });

  it('keeps the options of the host, and their palette source and edits, with the colours of hostPalette', () => {
    const stored = normalizeOptions({ pixelSize: 6, maxColors: 5, palette: { source: 'auto', hostColors: [{ id: 'old', rgb: [0, 0, 0] }] } });
    const options = initialOptions(stored, [{ id: 'new', rgb: [9, 9, 9] }]);
    expect(options.pixelSize).toBe(6);
    expect(options.maxColors).toBe(5);
    expect(options.palette.source).toBe('auto');
    expect(options.palette.hostColors).toEqual([{ id: 'new', rgb: [9, 9, 9] }]);
    // Without a host palette, the stored colours stay.
    expect(initialOptions(stored, undefined).palette.hostColors).toEqual([{ id: 'old', rgb: [0, 0, 0] }]);
  });

  it('gives the host palette as the source when the options have no palette', () => {
    expect(initialOptions({ maxColors: 4 }, ['#000000']).palette.source).toBe('host');
  });
});

describe('gridOfInput', () => {
  it('is the grid of the options only when they give a pixel size', () => {
    expect(gridOfInput(undefined)).toBeUndefined();
    expect(gridOfInput({ maxColors: 3 })).toBeUndefined();
    expect(gridOfInput({ pixelSize: 8, offsetX: 3 })).toEqual({ pixelSize: 8, offsetX: 3, offsetY: 0 });
  });
});

describe('sameOptions', () => {
  it('compares the normalized options', () => {
    const options = normalizeOptions({ pixelSize: 4 });
    expect(sameOptions(options, JSON.parse(JSON.stringify(options)))).toBe(true);
    expect(sameOptions(options, { pixelSize: 4 })).toBe(true);
    expect(sameOptions(options, { pixelSize: 5 })).toBe(false);
  });
});

describe('result and apply details', () => {
  it('carry the image, the indices and the palette of the result, with its options', () => {
    const source = { width: 4, height: 4, data: new Uint8ClampedArray(64).fill(200) };
    const options = normalizeOptions({ pixelSize: 2 });
    const result = processPixelArt(source, options);
    expect(resultDetail(result, options)).toEqual({ result, image: result.image, options });
    const detail = applyDetail(result, options);
    expect(detail).toMatchObject({ width: 2, height: 2, image: result.image, indices: result.indices, palette: result.palette, options });
  });
});

describe('image input', () => {
  it('recognizes and copies a PixelBuffer or an ImageData-like buffer', () => {
    const data = new Uint8ClampedArray(2 * 2 * 4).fill(7);
    expect(isPixelBufferLike({ width: 2, height: 2, data })).toBe(true);
    expect(isPixelBufferLike({ width: 2, height: 3, data })).toBe(false);
    expect(isPixelBufferLike({ width: 0, height: 0, data: new Uint8ClampedArray() })).toBe(false);
    expect(isPixelBufferLike('sprite.png')).toBe(false);
    const copy = copyPixelBuffer({ width: 2, height: 2, data });
    expect(copy.data).not.toBe(data);
    expect([...copy.data]).toEqual([...data]);
  });

  it('names an URL by its file', () => {
    expect(describeImageInput('https://example.com/sprites/hero%20one.png?v=2')).toBe('hero one.png');
    expect(describeImageInput('data:image/png;base64,AAAA')).toBeUndefined();
  });
});
