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

type Rgba = [number, number, number, number];

/** A random logical image (`colors` opaque colours, no transparency), reproducible from `seed`. */
export function randomLogical(width: number, height: number, colors: number, seed: number): PixelBuffer {
  const rand = seededRandom(seed);
  const palette: Rgb[] = Array.from({ length: colors }, () => [Math.floor(rand() * 256), Math.floor(rand() * 256), Math.floor(rand() * 256)]);
  const buf = makeBuffer(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = palette[Math.floor(rand() * colors)];
      setPixel(buf, x, y, [c[0], c[1], c[2], 255]);
    }
  }
  return buf;
}

export interface RenderGridParams {
  /** Source pixels per logical pixel, horizontally and vertically (may be fractional). */
  scaleX: number;
  scaleY: number;
  /** Where logical pixel (0, 0) starts, in source pixels (may be fractional). */
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  /** Colour of the source pixels outside the art (default: transparent). */
  background?: (x: number, y: number) => Rgba;
}

/**
 * Nearest-neighbour rendering of a logical image on an arbitrary (possibly fractional) grid, like
 * a screenshot resized without smoothing: source pixel (x, y) shows the logical pixel under its centre.
 * Transparent logical pixels and the area outside the art show `background`.
 */
export function renderGrid(logical: PixelBuffer, p: RenderGridParams): PixelBuffer {
  const out = makeBuffer(p.width, p.height);
  const background = p.background ?? (() => [0, 0, 0, 0] as Rgba);
  for (let y = 0; y < p.height; y++) {
    const ly = Math.floor((y + 0.5 - p.offsetY) / p.scaleY);
    for (let x = 0; x < p.width; x++) {
      const lx = Math.floor((x + 0.5 - p.offsetX) / p.scaleX);
      const inside = lx >= 0 && ly >= 0 && lx < logical.width && ly < logical.height;
      const px = inside ? getPixel(logical, lx, ly) : null;
      setPixel(out, x, y, px && px[3] > 0 ? px : background(x, y));
    }
  }
  return out;
}

/** Separable Gaussian blur (standard deviation `sigma`, like CSS `blur()`), clamped at the borders. */
export function gaussianBlur(src: PixelBuffer, sigma: number): PixelBuffer {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = Array.from({ length: radius * 2 + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)));
  const total = kernel.reduce((a, b) => a + b, 0);
  const k = kernel.map(v => v / total);
  const { width, height } = src;
  const pass = (input: Float64Array, horizontal: boolean): Float64Array => {
    const output = new Float64Array(input.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        for (let c = 0; c < 4; c++) {
          let acc = 0;
          for (let i = -radius; i <= radius; i++) {
            const sx = horizontal ? Math.min(width - 1, Math.max(0, x + i)) : x;
            const sy = horizontal ? y : Math.min(height - 1, Math.max(0, y + i));
            acc += input[(sy * width + sx) * 4 + c] * k[i + radius];
          }
          output[(y * width + x) * 4 + c] = acc;
        }
      }
    }
    return output;
  };
  const blurred = pass(pass(Float64Array.from(src.data), true), false);
  return { width, height, data: Uint8ClampedArray.from(blurred, v => Math.round(v)) };
}

/** Add uniform noise of +/- `amplitude` to the RGB channels (alpha untouched), reproducible from `seed`. */
export function addNoise(src: PixelBuffer, amplitude: number, seed: number): PixelBuffer {
  const rand = seededRandom(seed);
  const data = src.data.slice();
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) data[i + c] = data[i + c] + Math.round((rand() * 2 - 1) * amplitude);
  }
  return { width: src.width, height: src.height, data };
}

/** Linear gradient between two colours along the (0, 0) -> (width, height) diagonal, like a canvas linear gradient. */
export function diagonalGradient(width: number, height: number, from: Rgb, to: Rgb): (x: number, y: number) => Rgba {
  const len2 = width * width + height * height;
  return (x, y) => {
    const t = Math.min(1, Math.max(0, ((x + 0.5) * width + (y + 0.5) * height) / len2));
    return [Math.round(from[0] + (to[0] - from[0]) * t), Math.round(from[1] + (to[1] - from[1]) * t), Math.round(from[2] + (to[2] - from[2]) * t), 255];
  };
}

/** Pure-buffer port of the corrupted sample sprite (`test/browser/sample-sprite.mjs`) for tests that run in Node. */
const DEMO_ROWS = [
  '............................',
  '...........OOOOOO...........',
  '..........OCCCCCBO..........',
  '..........OCCCCCBO..........',
  '...........OOOOOO...........',
  '..........OGGGGGGO..........',
  '..........OGLLLLGO..........',
  '...........OGGGGO...........',
  '..........OGLLLLGO..........',
  '.........OGGLLLLGGO.........',
  '........OGLLBBBBLLGO........',
  '.......OGLBBPPPPBBLGO.......',
  '......OGLBPPPPPPPBBLGO......',
  '.....OGLBPPHHPPPPPBBLGO.....',
  '.....OGLBPHHHPPPPPPBLGO.....',
  '.....OGLBPHHPPPPPPDDLGO.....',
  '.....OGLBPPPPPPPPDDDLGO.....',
  '.....OGLBPPPPPPPDDDDLGO.....',
  '.....OGLBPPPPPPDDDDDLGO.....',
  '......OGLBPPPPDDDDDLGO......',
  '.......OGLBBDDDDDDBGO.......',
  '........OGGLDDDDLGGO........',
  '.........OOGGGGGGOO.........',
  '...........OOOOOO...........',
  '............................',
  '............................',
  '............................',
  '............................',
];

const DEMO_COLORS: Record<string, Rgb> = {
  O: [28, 22, 46],
  C: [184, 134, 84],
  B: [130, 88, 52],
  G: [132, 166, 198],
  L: [212, 232, 248],
  P: [62, 168, 238],
  H: [164, 232, 255],
  D: [34, 96, 178],
};

/**
 * The demo sprite without a canvas: 28x28 cells of 8 px at offset (3, 2) on a 240x240 diagonal
 * gradient, each cell with its own diagonal colour drift, four semi-transparent mixels, then a 0.6 px blur.
 */
export function demoSprite(): PixelBuffer {
  const grid = 28;
  const scale = 8;
  const offsetX = 3;
  const offsetY = 2;
  const size = grid * scale + 16;
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const bg = diagonalGradient(size, size, [0x18, 0x1a, 0x28], [0x22, 0x1b, 0x36]);
  const buf = makeBuffer(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) setPixel(buf, x, y, bg(x, y));

  for (let gy = 0; gy < grid; gy++) {
    for (let gx = 0; gx < grid; gx++) {
      const base = DEMO_COLORS[DEMO_ROWS[gy][gx]];
      if (!base) continue;
      const drift = Math.sin(gx * 0.4 + gy * 0.3) * 14;
      const c1 = [clamp(base[0] + drift), clamp(base[1] + drift * 0.8), clamp(base[2] - drift * 0.5)];
      const c2 = [clamp(base[0] - drift * 0.7), clamp(base[1] - drift * 0.5), clamp(base[2] + drift * 0.6)];
      const px = offsetX + gx * scale;
      const py = offsetY + gy * scale;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const t = (dx + dy + 1) / (2 * scale);
          setPixel(buf, px + dx, py + dy, [clamp(c1[0] + (c2[0] - c1[0]) * t), clamp(c1[1] + (c2[1] - c1[1]) * t), clamp(c1[2] + (c2[2] - c1[2]) * t), 255]);
        }
      }
    }
  }

  const mixel = (x: number, y: number, w: number, h: number, rgb: Rgb, alpha: number) => {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        const [r, g, b] = getPixel(buf, xx, yy);
        setPixel(buf, xx, yy, [clamp(r + (rgb[0] - r) * alpha), clamp(g + (rgb[1] - g) * alpha), clamp(b + (rgb[2] - b) * alpha), 255]);
      }
    }
  };
  mixel(offsetX + 9 * scale + 2, offsetY + 13 * scale + 3, 3, 3, [164, 232, 255], 0.55);
  mixel(offsetX + 14 * scale + 1, offsetY + 15 * scale + 5, 4, 2, [164, 232, 255], 0.55);
  mixel(offsetX + 10 * scale - 2, offsetY + 11 * scale + 2, 3, 5, [28, 22, 46], 0.45);
  mixel(offsetX + 17 * scale + 6, offsetY + 16 * scale + 1, 3, 4, [28, 22, 46], 0.45);

  return gaussianBlur(buf, 0.6);
}
