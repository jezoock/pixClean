import { inflateSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import type { PixelBuffer } from '../types';
import { zlibCompress } from './deflate';
import { encodePngIndexed, encodePngRgba, indexedBitDepth } from './png';
import { crc32 } from './checksum';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Lists chunks and verifies every CRC. */
function chunks(png: Uint8Array): { type: string; body: Uint8Array }[] {
  expect(Array.from(png.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const out = [];
  for (let pos = 8; pos < png.length;) {
    const len = view.getUint32(pos);
    const type = String.fromCharCode(...png.subarray(pos + 4, pos + 8));
    expect(view.getUint32(pos + 8 + len)).toBe(crc32(png.subarray(pos + 4, pos + 8 + len)));
    out.push({ type, body: png.subarray(pos + 8, pos + 8 + len) });
    pos += 12 + len;
  }
  return out;
}

function decode(png: Uint8Array) {
  return PNG.sync.read(Buffer.from(png));
}

function randomImage(w: number, h: number, seed: number): PixelBuffer {
  const r = rng(seed);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i++) data[i] = Math.floor(r() * 256);
  return { width: w, height: h, data };
}

describe('zlibCompress', () => {
  it('inflates back to the input with Node zlib, for varied inputs', () => {
    const r = rng(7);
    const inputs = [
      new Uint8Array(0),
      new Uint8Array([1]),
      new Uint8Array([1, 2, 3]),
      Uint8Array.from({ length: 70000 }, () => Math.floor(r() * 256)),
      Uint8Array.from({ length: 70000 }, (_, i) => (i * 7) % 13),
      new Uint8Array(300000).fill(42),
      Uint8Array.from({ length: 5000 }, (_, i) => (i % 3 === 0 ? 200 : 100)),
    ];
    for (const input of inputs) expect(new Uint8Array(inflateSync(zlibCompress(input)))).toEqual(input);
  });

  it('really compresses repetitive data', () => {
    expect(zlibCompress(new Uint8Array(100000).fill(1)).length).toBeLessThan(1000);
  });
});

describe('encodePngRgba', () => {
  it('decodes to the same pixels (random, odd sizes)', () => {
    for (const [w, h] of [
      [1, 1],
      [3, 5],
      [17, 9],
      [64, 64],
    ]) {
      const img = randomImage(w, h, w * 31 + h);
      const png = decode(encodePngRgba(img));
      expect([png.width, png.height]).toEqual([w, h]);
      expect(Array.from(png.data)).toEqual(Array.from(img.data));
    }
  });

  it('upscales with nearest neighbour', () => {
    const img = randomImage(4, 3, 3);
    const png = decode(encodePngRgba(img, { scale: 3 }));
    expect([png.width, png.height]).toEqual([12, 9]);
    for (let y = 0; y < 9; y++)
      for (let x = 0; x < 12; x++) {
        const s = ((y / 3) | 0) * 4 + ((x / 3) | 0);
        for (let c = 0; c < 4; c++) expect(png.data[(y * 12 + x) * 4 + c]).toBe(img.data[s * 4 + c]);
      }
  });

  it('has valid CRCs and a smooth image compresses well', () => {
    const data = new Uint8ClampedArray(128 * 128 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([200, 30, 30, 255], i);
    const bytes = encodePngRgba({ width: 128, height: 128, data });
    expect(chunks(bytes).map(c => c.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
    expect(bytes.length).toBeLessThan(1000);
  });

  it('validates input', () => {
    expect(() => encodePngRgba(randomImage(2, 2, 1), { scale: 0 })).toThrow(RangeError);
    expect(() => encodePngRgba(randomImage(2, 2, 1), { scale: 1.5 })).toThrow(RangeError);
    expect(() => encodePngRgba({ width: 2, height: 2, data: new Uint8ClampedArray(3) })).toThrow(RangeError);
  });
});

describe('encodePngIndexed', () => {
  const make = (n: number, w: number, h: number, withTransparent: boolean) => {
    const r = rng(n * 1000 + w);
    const palette = Array.from({ length: n }, () => [Math.floor(r() * 256), Math.floor(r() * 256), Math.floor(r() * 256)]);
    const indices = Int16Array.from({ length: w * h }, () => (withTransparent && r() < 0.2 ? -1 : Math.floor(r() * n)));
    return { palette, indices };
  };

  it('picks bit depth from palette size', () => {
    expect([1, 2, 3, 4, 5, 16, 17, 256].map(indexedBitDepth)).toEqual([1, 1, 2, 2, 4, 4, 8, 8]);
    for (const [n, depth] of [
      [2, 1],
      [3, 2],
      [4, 2],
      [9, 4],
      [16, 4],
      [40, 8],
      [256, 8],
    ]) {
      const { palette, indices } = make(n, 13, 7, false);
      const ihdr = chunks(encodePngIndexed(13, 7, indices, palette))[0].body;
      expect([ihdr[8], ihdr[9]]).toEqual([depth, 3]);
    }
  });

  it('round-trips pixels for every depth and width, opaque', () => {
    for (const n of [2, 3, 4, 5, 16, 17, 200]) {
      for (const w of [1, 7, 8, 9, 33]) {
        const { palette, indices } = make(n, w, 5, false);
        const png = decode(encodePngIndexed(w, 5, indices, palette));
        for (let i = 0; i < indices.length; i++) {
          const p = palette[indices[i]];
          expect(Array.from(png.data.subarray(i * 4, i * 4 + 4))).toEqual([...p, 255]);
        }
      }
    }
  });

  it('writes tRNS for transparent pixels (-1) and decodes alpha 0', () => {
    const { palette, indices } = make(5, 11, 6, true);
    const bytes = encodePngIndexed(11, 6, indices, palette);
    const list = chunks(bytes);
    expect(list.map(c => c.type)).toEqual(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);
    expect(list[1].body.length).toBe(6 * 3);
    expect(Array.from(list[2].body)).toEqual([255, 255, 255, 255, 255, 0]);
    const png = decode(bytes);
    for (let i = 0; i < indices.length; i++) {
      const px = Array.from(png.data.subarray(i * 4, i * 4 + 4));
      if (indices[i] === -1) expect(px[3]).toBe(0);
      else expect(px).toEqual([...palette[indices[i]], 255]);
    }
  });

  it('supports palette alpha and omits tRNS when fully opaque', () => {
    const png = encodePngIndexed(
      2,
      1,
      [0, 1],
      [
        [1, 2, 3],
        [4, 5, 6, 77],
      ],
    );
    expect(chunks(png).find(c => c.type === 'tRNS')?.body).toEqual(Uint8Array.from([255, 77]));
    expect(
      chunks(
        encodePngIndexed(
          2,
          1,
          [0, 1],
          [
            [1, 2, 3],
            [4, 5, 6],
          ],
        ),
      ).some(c => c.type === 'tRNS'),
    ).toBe(false);
  });

  it('counts the transparent entry toward the bit depth', () => {
    // 2 colours + transparent = 3 entries -> 2 bits
    expect(
      chunks(
        encodePngIndexed(
          2,
          1,
          [0, -1],
          [
            [1, 2, 3],
            [4, 5, 6],
          ],
        ),
      )[0].body[8],
    ).toBe(2);
  });

  it('upscales', () => {
    const { palette, indices } = make(4, 5, 3, true);
    const png = decode(encodePngIndexed(5, 3, indices, palette, { scale: 4 }));
    expect([png.width, png.height]).toEqual([20, 12]);
    for (let y = 0; y < 12; y++)
      for (let x = 0; x < 20; x++) {
        const v = indices[((y / 4) | 0) * 5 + ((x / 4) | 0)];
        const px = Array.from(png.data.subarray((y * 20 + x) * 4, (y * 20 + x) * 4 + 4));
        expect(px).toEqual(v === -1 ? [px[0], px[1], px[2], 0] : [...palette[v], 255]);
      }
  });

  it('rejects bad input', () => {
    expect(() => encodePngIndexed(1, 1, [3], [[0, 0, 0]])).toThrow(RangeError);
    expect(() => encodePngIndexed(2, 2, [0], [[0, 0, 0]])).toThrow(RangeError);
    expect(() => encodePngIndexed(1, 1, [0], [])).toThrow(RangeError);
    const big = Array.from({ length: 257 }, () => [0, 0, 0]);
    expect(() => encodePngIndexed(1, 1, [0], big)).toThrow(RangeError);
    expect(() =>
      encodePngIndexed(
        1,
        1,
        [-1],
        Array.from({ length: 256 }, () => [0, 0, 0]),
      ),
    ).toThrow(RangeError);
  });
});
