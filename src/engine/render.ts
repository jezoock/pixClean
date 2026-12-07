import { LIMITS } from './options';
import type { OutputInfo, OutputOptions, PaletteEntry, PixelBuffer } from './types';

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

/**
 * Render the cells as RGBA: each cell's colour fills its block of `info`, transparent cells stay `0,0,0,0`.
 * `indices` is row-major at grid resolution, -1 for transparent.
 */
export function renderOutput(indices: Int16Array, palette: readonly PaletteEntry[], grid: GridSize, info: OutputInfo): PixelBuffer {
  const { width, height } = info;
  const xs = cellBounds(grid.width, width, info.scale, info.offsetX);
  const ys = cellBounds(grid.height, height, info.scale, info.offsetY);
  const data = new Uint8ClampedArray(width * height * 4);

  for (let gy = 0; gy < grid.height; gy++) {
    for (let gx = 0; gx < grid.width; gx++) {
      const index = indices[gy * grid.width + gx];
      if (index < 0) continue;
      const [r, g, b] = palette[index].rgb;
      for (let y = ys[gy]; y < ys[gy + 1]; y++) {
        for (let x = xs[gx]; x < xs[gx + 1]; x++) {
          const p = (y * width + x) * 4;
          data[p] = r;
          data[p + 1] = g;
          data[p + 2] = b;
          data[p + 3] = 255;
        }
      }
    }
  }

  return { width, height, data };
}
