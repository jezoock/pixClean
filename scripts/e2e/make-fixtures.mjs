// Realistic test images for the end-to-end acceptance pass of the demo (scripts/e2e/run-e2e.mjs).
//
//   node scripts/e2e/make-fixtures.mjs [outDir]      (default: test/fixtures/e2e)
//
// - `sprite-nonuniform.png`: a 48 x 48 pixel-art sprite (several colours, transparent background) upscaled with NON-uniform
//   source pixel sizes (every column is 6, 7 or 8 px wide, every row 6, 7 or 8 px tall), then softened (blur on the edges),
//   noised and run through a JPEG-like artefact pass (8 x 8 DCT quantisation of the colour, quality ~75).
// - `sprite-nonuniform-soft.png`: the same non-uniform upscale with the blur only (no noise, no JPEG): the milder case.
// - `sprite-uniform.png`: the same sprite, clean, upscaled x8.
// - `sprite-truth.json`: the ground truth of the first one (the 48 x 48 palette indices and the cell edges).
//
// Everything is deterministic (seeded PRNG): re-running the script gives the same bytes.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

export const SIZE = 48;

/** Small seeded PRNG (mulberry32). */
export function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PALETTE = {
  '.': null,
  'O': [28, 22, 46], // outline
  'G': [76, 175, 80], // body
  'g': [129, 215, 110], // body light
  'D': [38, 116, 66], // body shadow
  'W': [248, 248, 240], // eye white
  'K': [20, 20, 30], // pupil
  'R': [220, 60, 60], // gem / tongue
  'r': [255, 140, 120], // gem highlight
  'Y': [250, 205, 60], // crown
  'y': [255, 240, 150], // crown highlight
  'B': [70, 110, 230], // gem blue
};

/** The 48 x 48 sprite as a grid of palette letters: a slime with a crown, a gem and a smile. Transparent background. */
export function spriteMap() {
  const rows = Array.from({ length: SIZE }, () => Array(SIZE).fill('.'));
  const set = (x, y, c) => x >= 0 && y >= 0 && x < SIZE && y < SIZE && (rows[y][x] = c);
  // Body: a rounded blob, outline then fill.
  const cx = 23.5;
  const body = (x, y) => {
    const dx = (x - cx) / 19;
    const dy = (y - 31) / 13.5;
    return dx * dx + dy * dy <= 1 && y >= 18;
  };
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      if (!body(x, y)) continue;
      const edge = !(body(x - 1, y) && body(x + 1, y) && body(x, y - 1) && body(x, y + 1));
      set(x, y, edge ? 'O' : 'G');
    }
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      if (rows[y][x] !== 'G') continue;
      if (y > 38 || (x > 32 && y > 33)) set(x, y, 'D');
      else if (y < 26 && x < 22 && x > 8) set(x, y, 'g');
    }
  // Eyes.
  for (const ex of [14, 28]) {
    for (let y = 24; y < 31; y++) for (let x = ex; x < ex + 6; x++) set(x, y, y === 24 || y === 30 || x === ex || x === ex + 5 ? 'O' : 'W');
    for (let y = 26; y < 30; y++) for (let x = ex + 2; x < ex + 5; x++) set(x, y, 'K');
    set(ex + 2, 26, 'W');
  }
  // Mouth.
  for (let x = 17; x <= 29; x++) set(x, 35, 'O');
  for (let x = 19; x <= 27; x++) set(x, 36, x > 22 && x < 26 ? 'R' : 'O');
  set(16, 34, 'O');
  set(30, 34, 'O');
  // Crown: three spikes on a band.
  for (let y = 11; y < 18; y++)
    for (let x = 14; x <= 33; x++) {
      const spike = [14, 15, 23, 24, 32, 33].includes(x) || (y >= 15 && true);
      const top = y < 15 ? (x - 14) % 9 < 2 : true;
      if (spike && top) set(x, y, y === 17 || x === 14 || x === 33 ? 'O' : y === 16 ? 'y' : 'Y');
    }
  for (let x = 15; x <= 32; x++) set(x, 15, x % 9 < 3 || x % 9 > 6 ? 'Y' : 'O');
  // Gem on the crown.
  for (const [dx, dy] of [
    [0, 0],
    [-1, 1],
    [0, 1],
    [1, 1],
    [0, 2],
  ])
    set(23 + dx, 13 + dy, dy === 0 ? 'r' : 'R');
  set(15, 16, 'B');
  set(32, 16, 'B');
  // A highlight dot on the body.
  set(11, 23, 'W');
  set(12, 23, 'W');
  set(11, 24, 'W');
  return rows.map(row => row.join(''));
}

/** Source pixel sizes: `count` widths cycling pseudo-randomly through 6, 7 and 8 px (no two equal in a row more than twice). */
export function irregularSizes(count, rand, choices = [6, 7, 8]) {
  const out = [];
  while (out.length < count) {
    const size = choices[Math.floor(rand() * choices.length)];
    if (out.length >= 2 && out.at(-1) === size && out.at(-2) === size) continue;
    out.push(size);
  }
  return out;
}

const edges = sizes => sizes.reduce((acc, size) => (acc.push(acc.at(-1) + size), acc), [0]);

/** Upscales the sprite with the given column widths and row heights into straight RGBA (Uint8 array). */
function upscale(map, widths, heights) {
  const xs = edges(widths);
  const ys = edges(heights);
  const width = xs.at(-1);
  const height = ys.at(-1);
  const data = new Uint8Array(width * height * 4);
  for (let gy = 0; gy < SIZE; gy++)
    for (let gx = 0; gx < SIZE; gx++) {
      const color = PALETTE[map[gy][gx]];
      if (!color) continue;
      for (let y = ys[gy]; y < ys[gy + 1]; y++)
        for (let x = xs[gx]; x < xs[gx + 1]; x++) {
          const i = (y * width + x) * 4;
          data[i] = color[0];
          data[i + 1] = color[1];
          data[i + 2] = color[2];
          data[i + 3] = 255;
        }
    }
  return { data, width, height, xs, ys };
}

/** A light 3 x 3 blur (weights 1-2-1) on premultiplied RGBA, `amount` 0..1 mixes with the original: soft edges, like a resampled AI sprite. */
function blur({ data, width, height }, amount) {
  const out = new Uint8Array(data.length);
  const kernel = [1, 2, 1];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let wsum = 0;
      for (let ky = -1; ky <= 1; ky++)
        for (let kx = -1; kx <= 1; kx++) {
          const sx = Math.min(width - 1, Math.max(0, x + kx));
          const sy = Math.min(height - 1, Math.max(0, y + ky));
          const w = kernel[ky + 1] * kernel[kx + 1];
          const i = (sy * width + sx) * 4;
          const alpha = data[i + 3] / 255;
          r += data[i] * alpha * w;
          g += data[i + 1] * alpha * w;
          b += data[i + 2] * alpha * w;
          a += alpha * w;
          wsum += w;
        }
      const i = (y * width + x) * 4;
      const alpha = a / wsum;
      const blurred = alpha > 0 ? [r / a, g / a, b / a] : [data[i], data[i + 1], data[i + 2]];
      const own = data[i + 3] / 255;
      const mix = (own, soft) => own * (1 - amount) + soft * amount;
      out[i] = Math.round(mix(data[i], blurred[0]));
      out[i + 1] = Math.round(mix(data[i + 1], blurred[1]));
      out[i + 2] = Math.round(mix(data[i + 2], blurred[2]));
      out[i + 3] = Math.round(mix(own, alpha) * 255);
    }
  return { data: out, width, height };
}

/** Gaussian-ish noise on the colour channels (and a little on the alpha of the visible pixels). */
function noise({ data, width, height }, rand, sigma) {
  const gauss = () => (rand() + rand() + rand() + rand() - 2) * 1.7;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    for (let c = 0; c < 3; c++) data[i + c] = Math.max(0, Math.min(255, Math.round(data[i + c] + gauss() * sigma)));
  }
  return { data, width, height };
}

// JPEG luminance and chrominance quantisation tables, scaled for quality ~75 (factor 0.5).
const QLUMA = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64,
  81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
const QCHROMA = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];
const COS = Array.from({ length: 8 }, (_, u) => Array.from({ length: 8 }, (_, x) => Math.cos(((2 * x + 1) * u * Math.PI) / 16)));
const C = u => (u === 0 ? Math.SQRT1_2 : 1);

/** Quantises one 8 x 8 block (levels in/out are plain arrays of 64): forward DCT, divide/round by the table, inverse DCT. */
function dctRoundTrip(block, table) {
  const coefficients = new Array(64);
  for (let v = 0; v < 8; v++)
    for (let u = 0; u < 8; u++) {
      let sum = 0;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) sum += block[y * 8 + x] * COS[u][x] * COS[v][y];
      const value = (C(u) * C(v) * sum) / 4;
      coefficients[v * 8 + u] = Math.round(value / table[v * 8 + u]) * table[v * 8 + u];
    }
  const out = new Array(64);
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      let sum = 0;
      for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) sum += C(u) * C(v) * coefficients[v * 8 + u] * COS[u][x] * COS[v][y];
      out[y * 8 + x] = sum / 4;
    }
  return out;
}

/** The artefacts of a JPEG round trip (4:4:4, no chroma subsampling), on the colour of the visible pixels; the alpha is kept. */
function jpegArtefacts({ data, width, height }) {
  const planes = [new Float32Array(width * height), new Float32Array(width * height), new Float32Array(width * height)];
  for (let p = 0; p < width * height; p++) {
    const [r, g, b] = [data[p * 4], data[p * 4 + 1], data[p * 4 + 2]];
    planes[0][p] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
    planes[1][p] = -0.168736 * r - 0.331264 * g + 0.5 * b;
    planes[2][p] = 0.5 * r - 0.418688 * g - 0.081312 * b;
  }
  for (let channel = 0; channel < 3; channel++)
    for (let by = 0; by < height; by += 8)
      for (let bx = 0; bx < width; bx += 8) {
        const block = new Array(64);
        for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) block[y * 8 + x] = planes[channel][Math.min(height - 1, by + y) * width + Math.min(width - 1, bx + x)];
        const back = dctRoundTrip(block, channel === 0 ? QLUMA : QCHROMA);
        for (let y = 0; y < 8 && by + y < height; y++) for (let x = 0; x < 8 && bx + x < width; x++) planes[channel][(by + y) * width + bx + x] = back[y * 8 + x];
      }
  const clamp = v => Math.max(0, Math.min(255, Math.round(v)));
  const out = new Uint8Array(data.length);
  for (let p = 0; p < width * height; p++) {
    const y = planes[0][p] + 128;
    const cb = planes[1][p];
    const cr = planes[2][p];
    out[p * 4] = clamp(y + 1.402 * cr);
    out[p * 4 + 1] = clamp(y - 0.344136 * cb - 0.714136 * cr);
    out[p * 4 + 2] = clamp(y + 1.772 * cb);
    out[p * 4 + 3] = data[p * 4 + 3];
  }
  return { data: out, width, height };
}

function encode({ data, width, height }) {
  const png = new PNG({ width, height });
  png.data = Buffer.from(data);
  return PNG.sync.write(png);
}

/** Builds every fixture: `{ nonuniform: Buffer, soft: Buffer, uniform: Buffer, truth: object }`. */
export function buildFixtures() {
  const map = spriteMap();
  const rand = prng(2026);
  const widths = irregularSizes(SIZE, rand);
  const heights = irregularSizes(SIZE, rand);
  const raw = upscale(map, widths, heights);
  const soft = blur(raw, 0.7);
  const noisy = noise(soft, rand, 3);
  const jpeg = jpegArtefacts(noisy);
  const letters = Object.keys(PALETTE).filter(letter => letter !== '.');
  const clean = upscale(map, Array(SIZE).fill(8), Array(SIZE).fill(8));
  return {
    nonuniform: encode(jpeg),
    soft: encode(soft),
    uniform: encode(clean),
    truth: {
      size: SIZE,
      width: raw.width,
      height: raw.height,
      xs: raw.xs,
      ys: raw.ys,
      colors: letters.map(letter => PALETTE[letter]),
      /** The 48 x 48 map: '.' transparent, else a letter of `colorLetters`. */
      map,
      colorLetters: letters,
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '../../test/fixtures/e2e'));
  const { nonuniform, soft, uniform, truth } = buildFixtures();
  await mkdir(out, { recursive: true });
  await writeFile(join(out, 'sprite-nonuniform.png'), nonuniform);
  await writeFile(join(out, 'sprite-nonuniform-soft.png'), soft);
  await writeFile(join(out, 'sprite-uniform.png'), uniform);
  await writeFile(join(out, 'sprite-truth.json'), `${JSON.stringify(truth)}\n`);
  console.log(`fixtures written to ${out}: nonuniform ${truth.width}x${truth.height} (${nonuniform.length} B), uniform 384x384 (${uniform.length} B)`);
}
