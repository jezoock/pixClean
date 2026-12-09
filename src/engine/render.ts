import { LIMITS } from './options';
import type { GridGeometry, OutputInfo, OutputOptions, PaletteEntry, PixelBuffer } from './types';

export interface GridSize {
  width: number;
  height: number;
}

/** The grid parameters the output is aligned on (see `OutputInfo`). */
export interface GridAlignment {
  pixelSize: number;
  offsetX: number;
  offsetY: number;
}

/**
 * Size of the rendered image and how its cells map to it. `source` keeps the source's size; `scale` takes
 * `output.scale`, lowered if needed so that no side exceeds `LIMITS.outputSide` (the returned `scale` is the one used).
 */
export function planOutput(output: OutputOptions, grid: GridSize, source: GridSize, align: GridAlignment): OutputInfo {
  if (output.mode === 'source') {
    return { mode: 'source', width: source.width, height: source.height, scale: align.pixelSize, offsetX: align.offsetX, offsetY: align.offsetY };
  }
  if (output.mode === 'scale') {
    const fit = Math.floor(LIMITS.outputSide / Math.max(grid.width, grid.height));
    const scale = Math.max(1, Math.min(output.scale, fit));
    return { mode: 'scale', width: grid.width * scale, height: grid.height * scale, scale, offsetX: 0, offsetY: 0 };
  }
  return { mode: 'grid', width: grid.width, height: grid.height, scale: 1, offsetX: 0, offsetY: 0 };
}

/**
 * Rendered boundaries of the `count` cells along one axis: cell `k` covers `[bounds[k], bounds[k + 1])`.
 * Edges are rounded like the sampling does (`sampleCell` rounds the cell's start and end), so a rendered
 * block covers exactly the source pixels its cell was sampled from. The first and last cells extend to the border.
 * With `scale >= 1` every cell gets at least one column.
 */
function cellBounds(count: number, total: number, scale: number, offset: number): Int32Array {
  const bounds = new Int32Array(count + 1);
  for (let k = 1; k < count; k++) {
    const edge = Math.min(total, Math.max(0, Math.round(offset + k * scale)));
    bounds[k] = Math.max(bounds[k - 1], edge);
  }
  bounds[count] = total;
  return bounds;
}

/** Source boundaries of a non-uniform geometry as rendered boundaries: the outer cells extend to the border. */
function geometryBounds(bounds: readonly number[], total: number): Int32Array {
  const out = Int32Array.from(bounds, v => Math.min(total, Math.max(0, v)));
  out[0] = 0;
  out[out.length - 1] = total;
  for (let k = 1; k < out.length; k++) out[k] = Math.max(out[k - 1], out[k]);
  return out;
}

function fillRect(data: Uint8ClampedArray, width: number, x0: number, y0: number, x1: number, y1: number, rgba: readonly number[]): void {
  const [r, g, b, a] = rgba;
  for (let y = y0; y < y1; y++) {
    for (let x = x0, p = (y * width + x0) * 4; x < x1; x++, p += 4) {
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = a;
    }
  }
}

/**
 * Render the cells as RGBA: each cell's colour fills its block of `info`, transparent cells stay `0,0,0,0`.
 * `indices` is row-major at grid resolution, -1 for transparent.
 *
 * In `source` mode with a non-uniform `geometry` (multi-pass), the blocks are the geometry's source boundaries (outer
 * cells extended to the border); for `cells`, every cell is then painted again over its own source rectangle, in
 * row-major order (a transparent cell clears its rectangle).
 */
export function renderOutput(indices: Int16Array, palette: readonly PaletteEntry[], grid: GridSize, info: OutputInfo, geometry?: GridGeometry): PixelBuffer {
  const { width, height } = info;
  const exact = info.mode === 'source' && geometry !== undefined && geometry.kind !== 'uniform';
  const xs = exact ? geometryBounds(geometry.xs, width) : cellBounds(grid.width, width, info.scale, info.offsetX);
  const ys = exact ? geometryBounds(geometry.ys, height) : cellBounds(grid.height, height, info.scale, info.offsetY);
  const data = new Uint8ClampedArray(width * height * 4);
  const TRANSPARENT = [0, 0, 0, 0];
  const rgbaOf = (index: number): readonly number[] => (index < 0 ? TRANSPARENT : [...palette[index].rgb, 255]);

  for (let gy = 0; gy < grid.height; gy++) {
    for (let gx = 0; gx < grid.width; gx++) {
      const index = indices[gy * grid.width + gx];
      if (index < 0) continue;
      fillRect(data, width, xs[gx], ys[gy], xs[gx + 1], ys[gy + 1], rgbaOf(index));
    }
  }

  const rects = exact ? geometry.cells : null;
  if (rects) {
    for (let i = 0; i < grid.width * grid.height; i++) {
      const o = i * 4;
      const x0 = Math.max(0, rects[o]);
      const y0 = Math.max(0, rects[o + 1]);
      fillRect(data, width, x0, y0, Math.min(width, rects[o + 2]), Math.min(height, rects[o + 3]), rgbaOf(indices[i]));
    }
  }

  return { width, height, data };
}
