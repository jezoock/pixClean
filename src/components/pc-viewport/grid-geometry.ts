/**
 * The real geometry of a multi-pass grid in the plane of the source (`ProcessResult.grid`): which cell is under a point,
 * where a cell lies, and the result painted at the place of its cells. Pure module (no DOM).
 *
 * A uniform grid keeps the simple mapping of `viewport-math.ts` (`pixelSize`, offsets, possibly fractional). With
 * `lines` or `cells`, the columns and the rows have their own widths: a source x falls in column `gx` when
 * `xs[gx] <= x < xs[gx + 1]` (a binary search), same on y; with `cells`, each cell was then sampled from its own
 * rectangle, painted over the lattice in row-major order.
 */
import type { GridGeometry, PixelBuffer } from '../../engine';
import type { Point } from './viewport-math';

/** A rectangle of the source plane: `[x0, x1) x [y0, y1)`, in source pixels. */
export interface CellRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Whether the result was placed by a multi-pass refinement (`lines`, `cells`): the view then follows `xs`/`ys`, not `pixelSize`. */
export function isIrregular(geometry: GridGeometry | null | undefined): geometry is GridGeometry {
  return !!geometry && geometry.kind !== 'uniform' && geometry.xs.length >= 2 && geometry.ys.length >= 2;
}

/**
 * The band `k` of non-decreasing `bounds` that holds `value` (`bounds[k] <= value < bounds[k + 1]`), by binary search,
 * or -1 outside `[bounds[0], bounds[last])`. Empty bands (equal bounds) never hold a value.
 */
export function bandAt(bounds: ArrayLike<number>, value: number): number {
  const last = bounds.length - 1;
  if (last < 1 || !(value >= bounds[0]) || !(value < bounds[last])) return -1;
  // The largest k in [0, last - 1] with bounds[k] <= value: bounds[k + 1] > value, so its band is not empty.
  let low = 0;
  let high = last - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (bounds[middle] <= value) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** The band that holds `value`, or the first or the last one when it lies before or after them. */
export function nearestBand(bounds: ArrayLike<number>, value: number): number {
  const last = bounds.length - 1;
  if (last < 1) return -1;
  const band = bandAt(bounds, value);
  if (band >= 0) return band;
  return value < bounds[0] ? 0 : last - 1;
}

/** Where cell `(gx, gy)` was sampled from: its own rectangle for free cells, its column and row otherwise. */
export function cellRect(geometry: GridGeometry, gx: number, gy: number): CellRect {
  const columns = geometry.xs.length - 1;
  const { cells } = geometry;
  if (cells) {
    const o = (gy * columns + gx) * 4;
    if (o + 3 < cells.length) return { x0: cells[o], y0: cells[o + 1], x1: cells[o + 2], y1: cells[o + 3] };
  }
  return { x0: geometry.xs[gx], y0: geometry.ys[gy], x1: geometry.xs[gx + 1], y1: geometry.ys[gy + 1] };
}

const contains = (rect: CellRect, point: Point): boolean => point.x >= rect.x0 && point.x < rect.x1 && point.y >= rect.y0 && point.y < rect.y1;

/** How far (in cells) a free cell is looked for around the lattice cell of a point: a cell moves less than a period. */
const FREE_CELL_REACH = 2;

/**
 * The cell under a point of the source plane, or null outside the grid. With free cells, the one painted last (row-major
 * order) whose rectangle holds the point wins, as in the rendering; a point that no rectangle holds belongs to its
 * lattice cell.
 */
export function cellAt(geometry: GridGeometry, point: Point): Point | null {
  const gx = bandAt(geometry.xs, point.x);
  const gy = bandAt(geometry.ys, point.y);
  if (geometry.cells) {
    const columns = geometry.xs.length - 1;
    const rows = geometry.ys.length - 1;
    const cx = nearestBand(geometry.xs, point.x);
    const cy = nearestBand(geometry.ys, point.y);
    for (let y = Math.min(rows - 1, cy + FREE_CELL_REACH); y >= Math.max(0, cy - FREE_CELL_REACH); y--) {
      for (let x = Math.min(columns - 1, cx + FREE_CELL_REACH); x >= Math.max(0, cx - FREE_CELL_REACH); x--) {
        if (contains(cellRect(geometry, x, y), point)) return { x, y };
      }
    }
  }
  return gx < 0 || gy < 0 ? null : { x: gx, y: gy };
}

/** The cell nearest to a point (the cell under it, else the closest one of the lattice): where a keyboard cursor starts. */
export function nearestCell(geometry: GridGeometry, point: Point): Point | null {
  const hit = cellAt(geometry, point);
  if (hit) return hit;
  const x = nearestBand(geometry.xs, point.x);
  const y = nearestBand(geometry.ys, point.y);
  return x < 0 || y < 0 ? null : { x, y };
}

function fill(data: Uint8ClampedArray, width: number, height: number, rect: CellRect, source: Uint8ClampedArray, at: number): void {
  const x0 = Math.max(0, rect.x0);
  const x1 = Math.min(width, rect.x1);
  const y0 = Math.max(0, rect.y0);
  const y1 = Math.min(height, rect.y1);
  if (x1 <= x0 || y1 <= y0) return;
  const r = source[at];
  const g = source[at + 1];
  const b = source[at + 2];
  const a = source[at + 3];
  for (let y = y0; y < y1; y++) {
    for (let p = (y * width + x0) * 4, end = (y * width + x1) * 4; p < end; p += 4) {
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = a;
    }
  }
}

/**
 * An image at grid resolution (one pixel per cell, `columns` x `rows` of the geometry) painted at the place of its cells
 * in a `width` x `height` image of the source plane: every cell fills its column and row, then, for free cells, its own
 * rectangle in row-major order (a transparent cell clears it). Outside the grid stays transparent.
 */
export function placeGridImage(image: PixelBuffer, geometry: GridGeometry, width: number, height: number): PixelBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  const columns = Math.min(image.width, geometry.xs.length - 1);
  const rows = Math.min(image.height, geometry.ys.length - 1);
  const { xs, ys } = geometry;
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < columns; gx++) fill(data, width, height, { x0: xs[gx], y0: ys[gy], x1: xs[gx + 1], y1: ys[gy + 1] }, image.data, (gy * image.width + gx) * 4);
  }
  if (geometry.cells) {
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < columns; gx++) fill(data, width, height, cellRect(geometry, gx, gy), image.data, (gy * image.width + gx) * 4);
    }
  }
  return { width, height, data };
}

/** The bounds within `[from, to]`, or none when there are more than `limit` (a grid too dense to read). */
export function visibleBounds(bounds: ArrayLike<number>, from: number, to: number, limit = 4000): number[] {
  const out: number[] = [];
  for (let i = 0; i < bounds.length; i++) {
    const value = bounds[i];
    if (value < from || value > to || (out.length > 0 && out[out.length - 1] === value)) continue;
    if (out.length >= limit) return [];
    out.push(value);
  }
  return out;
}

/** The mean width of a band of `bounds` (source pixels per cell along that axis), or 0 without a band. */
export function meanBand(bounds: ArrayLike<number>): number {
  const last = bounds.length - 1;
  return last < 1 ? 0 : (bounds[last] - bounds[0]) / last;
}
