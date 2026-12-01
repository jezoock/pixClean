import type { PixelBuffer, Rgb } from './types';

export function makeBuffer(width: number, height: number, fill: [number, number, number, number] = [0, 0, 0, 0]): PixelBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(fill, i * 4);
  return { width, height, data };
}

export function setPixel(buf: PixelBuffer, x: number, y: number, rgba: [number, number, number, number]): void {
  buf.data.set(rgba, (y * buf.width + x) * 4);
}

export function getPixel(buf: PixelBuffer, x: number, y: number): [number, number, number, number] {
  const i = (y * buf.width + x) * 4;
  return [buf.data[i], buf.data[i + 1], buf.data[i + 2], buf.data[i + 3]];
}

/** Build a buffer from rows of single-character keys; `.` (or any unknown key) is transparent. */
export function fromRows(rows: string[], palette: Record<string, Rgb>): PixelBuffer {
  const buf = makeBuffer(rows[0].length, rows.length);
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      const c = palette[ch];
      if (c) setPixel(buf, x, y, [c[0], c[1], c[2], 255]);
    }),
  );
  return buf;
}

/**
 * Upscale a logical image by an integer factor and embed it in a larger canvas at (offsetX, offsetY),
 * with `margin` extra source pixels on the right and bottom. The area outside the art is fully transparent.
 */
export function upscale(logical: PixelBuffer, scale: number, offsetX: number, offsetY: number, margin = 0): PixelBuffer {
  const out = makeBuffer(offsetX + logical.width * scale + margin, offsetY + logical.height * scale + margin);
  for (let y = 0; y < logical.height; y++) {
    for (let x = 0; x < logical.width; x++) {
      const px = getPixel(logical, x, y);
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) setPixel(out, offsetX + x * scale + dx, offsetY + y * scale + dy, px);
      }
    }
  }
  return out;
}

/** Tiny deterministic PRNG (mulberry32) so "noisy" fixtures are reproducible. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
