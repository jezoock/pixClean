/** Pure PNG encoders (indexed and RGBA) with real zlib compression. */
import type { PixelBuffer } from '../types';
import { crc32 } from './checksum';
import { zlibCompress } from './deflate';

/** Palette colour: `[r, g, b]` or `[r, g, b, a]` (alpha 0..255, default 255). */
export type PngPaletteColor = readonly number[];

export interface PngOptions {
  /** Integer nearest-neighbour upscale factor (>= 1, default 1). */
  scale?: number;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function checkScale(scale: number | undefined): number {
  const s = scale ?? 1;
  if (!Number.isInteger(s) || s < 1) throw new RangeError(`PNG scale must be a positive integer, got ${s}`);
  return s;
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
  return out;
}

function assemble(chunks: Uint8Array[]): Uint8Array {
  const total = SIGNATURE.length + chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  out.set(SIGNATURE);
  let pos = SIGNATURE.length;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function ihdr(width: number, height: number, depth: number, colorType: number): Uint8Array {
  const body = new Uint8Array(13);
  const view = new DataView(body.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  body[8] = depth;
  body[9] = colorType;
  return chunk('IHDR', body);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/**
 * Filters raw scanlines (each `rowBytes` long) choosing, per row, the filter
 * with the smallest sum of absolute (signed) residuals. Returns `height * (1 + rowBytes)` bytes.
 */
function filterRows(raw: Uint8Array, rowBytes: number, height: number, bpp: number): Uint8Array {
  const out = new Uint8Array(height * (rowBytes + 1));
  const candidates = [0, 1, 2, 3, 4].map(() => new Uint8Array(rowBytes));
  for (let y = 0; y < height; y++) {
    const row = raw.subarray(y * rowBytes, (y + 1) * rowBytes);
    const up = y > 0 ? raw.subarray((y - 1) * rowBytes, y * rowBytes) : null;
    for (let x = 0; x < rowBytes; x++) {
      const a = x >= bpp ? row[x - bpp] : 0;
      const b = up ? up[x] : 0;
      const c = up && x >= bpp ? up[x - bpp] : 0;
      const v = row[x];
      candidates[0][x] = v;
      candidates[1][x] = (v - a) & 255;
      candidates[2][x] = (v - b) & 255;
      candidates[3][x] = (v - ((a + b) >> 1)) & 255;
      candidates[4][x] = (v - paeth(a, b, c)) & 255;
    }
    let best = 0;
    let bestScore = Infinity;
    for (let f = 0; f < 5; f++) {
      let score = 0;
      const cand = candidates[f];
      for (let x = 0; x < rowBytes; x++) score += cand[x] < 128 ? cand[x] : 256 - cand[x];
      if (score < bestScore) {
        bestScore = score;
        best = f;
      }
    }
    const base = y * (rowBytes + 1);
    out[base] = best;
    out.set(candidates[best], base + 1);
  }
  return out;
}

/** RGBA (colour type 6, 8 bit) PNG of `image`, optionally upscaled by an integer factor. */
export function encodePngRgba(image: PixelBuffer, options: PngOptions = {}): Uint8Array {
  const scale = checkScale(options.scale);
  const { width, height, data } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new RangeError('PNG image must be at least 1x1');
  if (data.length !== width * height * 4) throw new RangeError('PixelBuffer data length does not match width * height * 4');
  const w = width * scale;
  const h = height * scale;
  const rowBytes = w * 4;
  const raw = new Uint8Array(rowBytes * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.floor(y / scale);
    let o = y * rowBytes;
    for (let x = 0; x < w; x++) {
      const s = (sy * width + Math.floor(x / scale)) * 4;
      raw[o++] = data[s];
      raw[o++] = data[s + 1];
      raw[o++] = data[s + 2];
      raw[o++] = data[s + 3];
    }
  }
  const idat = zlibCompress(filterRows(raw, rowBytes, h, 4));
  return assemble([ihdr(w, h, 8, 6), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))]);
}

/** Bit depth (1, 2, 4 or 8) needed to index `colorCount` palette entries. */
export function indexedBitDepth(colorCount: number): 1 | 2 | 4 | 8 {
  if (colorCount <= 2) return 1;
  if (colorCount <= 4) return 2;
  if (colorCount <= 16) return 4;
  return 8;
}

const clampByte = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/**
 * Indexed (colour type 3) PNG. `indices` is row-major, `width * height` long: a palette index, or
 * -1 for a transparent pixel. If any pixel is -1, one fully transparent entry is appended after
 * the palette (and listed in `tRNS`); palette colours given with an alpha < 255 also go to `tRNS`.
 * Bit depth is the smallest of 1/2/4/8 that fits the resulting entry count (max 256).
 */
export function encodePngIndexed(width: number, height: number, indices: ArrayLike<number>, palette: readonly PngPaletteColor[], options: PngOptions = {}): Uint8Array {
  const scale = checkScale(options.scale);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new RangeError('PNG image must be at least 1x1');
  if (indices.length !== width * height) throw new RangeError('indices length does not match width * height');

  let hasTransparent = false;
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    if (v === -1) hasTransparent = true;
    else if (!Number.isInteger(v) || v < 0 || v >= palette.length) throw new RangeError(`palette index ${v} out of range at pixel ${i}`);
  }
  const entries = palette.length + (hasTransparent ? 1 : 0);
  if (entries < 1) throw new RangeError('palette is empty');
  if (entries > 256) throw new RangeError(`palette has ${entries} entries, PNG allows at most 256`);
  const transparentIndex = palette.length;
  const depth = indexedBitDepth(entries);

  const plte = new Uint8Array(entries * 3);
  const alphas = new Uint8Array(entries).fill(255);
  palette.forEach((c, i) => {
    plte[i * 3] = clampByte(c[0]);
    plte[i * 3 + 1] = clampByte(c[1]);
    plte[i * 3 + 2] = clampByte(c[2]);
    if (c.length > 3) alphas[i] = clampByte(c[3]);
  });
  if (hasTransparent) alphas[transparentIndex] = 0;
  let trnsLen = entries;
  while (trnsLen > 0 && alphas[trnsLen - 1] === 255) trnsLen--;

  const w = width * scale;
  const h = height * scale;
  const rowBytes = Math.ceil((w * depth) / 8);
  const raw = new Uint8Array(rowBytes * h);
  const perByte = 8 / depth;
  for (let y = 0; y < h; y++) {
    const sy = Math.floor(y / scale);
    const base = y * rowBytes;
    for (let x = 0; x < w; x++) {
      const v = indices[sy * width + Math.floor(x / scale)];
      const idx = v === -1 ? transparentIndex : v;
      const slot = x % perByte;
      raw[base + Math.floor(x / perByte)] |= idx << (8 - depth * (slot + 1));
    }
  }

  const chunks = [ihdr(w, h, depth, 3), chunk('PLTE', plte)];
  if (trnsLen > 0) chunks.push(chunk('tRNS', alphas.subarray(0, trnsLen)));
  chunks.push(chunk('IDAT', zlibCompress(filterRows(raw, rowBytes, h, 1))), chunk('IEND', new Uint8Array(0)));
  return assemble(chunks);
}
