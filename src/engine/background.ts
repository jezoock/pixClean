import type { BackgroundOptions, BackgroundResult, GridParams, Rgb } from './types';

/** `auto` gives up when fewer than this share of the border cells look like the background. */
const MIN_BORDER_SHARE = 0.2;
/** Most colours reported for a detected gradient (same cap as `background.colors`). */
const MAX_REPORTED_COLORS = 8;

/** A set of colours with a "is anything within the tolerance" lookup (largest per-channel difference), through a bucket grid. */
class ColorSet {
  private readonly width: number;
  private readonly buckets = new Map<number, number[]>();
  private readonly seen = new Set<number>();

  constructor(private readonly tolerance: number) {
    // Buckets at least as wide as the tolerance: a match is always in the 3x3x3 buckets around.
    this.width = Math.max(1, tolerance);
  }

  private key(bx: number, by: number, bz: number): number {
    return (bx * 1024 + by) * 1024 + bz;
  }

  add(r: number, g: number, b: number): void {
    const exact = (r << 16) | (g << 8) | b;
    if (this.seen.has(exact)) return;
    this.seen.add(exact);
    const k = this.key(Math.floor(r / this.width), Math.floor(g / this.width), Math.floor(b / this.width));
    const list = this.buckets.get(k);
    if (list) list.push(r, g, b);
    else this.buckets.set(k, [r, g, b]);
  }

  matches(r: number, g: number, b: number): boolean {
    const w = this.width;
    const bx = Math.floor(r / w);
    const by = Math.floor(g / w);
    const bz = Math.floor(b / w);
    const t = this.tolerance;
    for (let x = bx - 1; x <= bx + 1; x++) {
      for (let y = by - 1; y <= by + 1; y++) {
        for (let z = bz - 1; z <= bz + 1; z++) {
          const list = this.buckets.get(this.key(x, y, z));
          if (!list) continue;
          for (let i = 0; i < list.length; i += 3) {
            if (Math.abs(list[i] - r) <= t && Math.abs(list[i + 1] - g) <= t && Math.abs(list[i + 2] - b) <= t) return true;
          }
        }
      }
    }
    return false;
  }
}

/** Border cells in ring order (top row, right column, bottom row, left column), each once. */
function borderCells(width: number, height: number): number[] {
  const out: number[] = [];
  if (width === 1 || height === 1) {
    for (let i = 0; i < width * height; i++) out.push(i);
    return out;
  }
  for (let x = 0; x < width; x++) out.push(x);
  for (let y = 1; y < height; y++) out.push(y * width + width - 1);
  for (let x = width - 2; x >= 0; x--) out.push((height - 1) * width + x);
  for (let y = height - 2; y >= 1; y--) out.push(y * width);
  return out;
}

/** What the background is, and where a connected removal starts. */
interface Target {
  /** Cells within the tolerance of one of these colours match. */
  set: ColorSet;
  /** Cells the connected flood starts from. */
  seeds: number[];
  /** Follow a gradient: a cell joins when close to the background cell next to it, not to `set`. */
  follow: boolean;
  /** Reported in the result. */
  colors: Rgb[];
}

/** Grid view of the sampled cells. */
class Cells {
  constructor(
    private readonly data: Uint8ClampedArray,
    readonly tolerance: number,
  ) {}

  opaque(i: number): boolean {
    return this.data[i * 4 + 3] !== 0;
  }

  rgb(i: number): Rgb {
    const p = i * 4;
    return [this.data[p], this.data[p + 1], this.data[p + 2]];
  }

  /** Both opaque and within the tolerance on every channel. */
  close(a: number, b: number): boolean {
    const d = this.data;
    const t = this.tolerance;
    return this.opaque(a) && this.opaque(b) && Math.abs(d[a * 4] - d[b * 4]) <= t && Math.abs(d[a * 4 + 1] - d[b * 4 + 1]) <= t && Math.abs(d[a * 4 + 2] - d[b * 4 + 2]) <= t;
  }

  inSet(i: number, set: ColorSet): boolean {
    const p = i * 4;
    return this.data[p + 3] !== 0 && set.matches(this.data[p], this.data[p + 1], this.data[p + 2]);
  }
}

function singleColorSet(tolerance: number, c: Rgb): ColorSet {
  const set = new ColorSet(tolerance);
  set.add(c[0], c[1], c[2]);
  return set;
}

/** Runs of consecutive opaque border cells that change by at most the tolerance from one to the next (the ring is closed). */
function borderRuns(ring: readonly number[], cells: Cells): number[][] {
  const runs: number[][] = [];
  let run: number[] = [];
  for (const cell of ring) {
    if (!cells.opaque(cell)) {
      if (run.length) runs.push(run);
      run = [];
    } else if (run.length && !cells.close(run[run.length - 1], cell)) {
      runs.push(run);
      run = [cell];
    } else {
      run.push(cell);
    }
  }
  if (run.length) runs.push(run);
  if (runs.length > 1) {
    const first = runs[0];
    const last = runs[runs.length - 1];
    if (cells.close(last[last.length - 1], first[0])) {
      runs[0] = last.concat(first);
      runs.pop();
    }
  }
  return runs;
}

/** The background is the longest run of similar border cells; the rest of the border that matches it (past a sprite touching the edge) is background too. */
function autoTarget(cells: Cells, ring: readonly number[]): Target | null {
  const runs = borderRuns(ring, cells);
  if (runs.length === 0) return null;
  let main = runs[0];
  for (const run of runs) if (run.length > main.length) main = run;

  const set = new ColorSet(cells.tolerance);
  for (const cell of main) set.add(...cells.rgb(cell));
  const seeds = ring.filter(cell => cells.inSet(cell, set));
  if (seeds.length < ring.length * MIN_BORDER_SHARE) return null;

  const unique: Rgb[] = [];
  const seen = new Set<number>();
  const sum = [0, 0, 0];
  for (const cell of seeds) {
    const c = cells.rgb(cell);
    sum[0] += c[0];
    sum[1] += c[1];
    sum[2] += c[2];
    const key = (c[0] << 16) | (c[1] << 8) | c[2];
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(c);
    }
  }
  const mean: Rgb = [Math.round(sum[0] / seeds.length), Math.round(sum[1] / seeds.length), Math.round(sum[2] / seeds.length)];
  const t = cells.tolerance;
  const flat = unique.every(c => Math.abs(c[0] - mean[0]) <= t && Math.abs(c[1] - mean[1]) <= t && Math.abs(c[2] - mean[2]) <= t);
  if (flat) return { set: singleColorSet(t, mean), seeds, follow: false, colors: [mean] };

  const colors =
    unique.length <= MAX_REPORTED_COLORS
      ? unique
      : Array.from({ length: MAX_REPORTED_COLORS }, (_, i) => unique[Math.floor((i * (unique.length - 1)) / (MAX_REPORTED_COLORS - 1))]);
  return { set, seeds, follow: true, colors };
}

/** The grid the cells come from: the uniform grid's parameters, or explicit source boundaries (see `GridGeometry`). */
export type CellGrid = GridParams | { xs: readonly number[]; ys: readonly number[] };

/** Index of the line of `bounds` that contains `value` (the last `k` with `bounds[k] <= value`), clamped to `[0, count)`. */
function lineAt(bounds: readonly number[], value: number, count: number): number {
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (bounds[mid] <= value) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function findTarget(cells: Cells, width: number, height: number, options: BackgroundOptions, grid: CellGrid): Target | null {
  const t = cells.tolerance;
  if (options.mode === 'point') {
    if (!options.point) return null;
    const { x, y } = options.point;
    const gx = 'xs' in grid ? lineAt(grid.xs, x, width) : Math.min(width - 1, Math.max(0, Math.floor((x - grid.offsetX) / grid.pixelSize)));
    const gy = 'ys' in grid ? lineAt(grid.ys, y, height) : Math.min(height - 1, Math.max(0, Math.floor((y - grid.offsetY) / grid.pixelSize)));
    const cell = gy * width + gx;
    if (!cells.opaque(cell)) return null;
    const color = cells.rgb(cell);
    return { set: singleColorSet(t, color), seeds: [cell], follow: true, colors: [color] };
  }
  const ring = borderCells(width, height);
  if (options.mode === 'color') {
    if (options.colors.length === 0) return null;
    const set = new ColorSet(t);
    for (const [r, g, b] of options.colors) set.add(r, g, b);
    return { set, seeds: ring, follow: false, colors: options.colors.map(c => [c[0], c[1], c[2]]) };
  }
  return autoTarget(cells, ring);
}

/**
 * Find the background of `sampled` (the RGBA grid, alpha 0 or 255) and report the cells to make transparent.
 * Pure and deterministic. Already-transparent cells are never background and do not connect regions;
 * cells are 4-connected.
 *
 * - `auto`: on a flat border the background is that colour (within the tolerance of the mean border colour); on
 *   a gradient, the connected flood follows it from cell to cell, each step within the tolerance.
 * - `color`: cells within the tolerance of a given colour.
 * - `point`: the colour of the picked cell (located with `grid`); the connected flood follows gradients like `auto`.
 * - `connectedOnly: false` removes every cell within the tolerance of a background colour, holes included.
 */
export function detectBackground(sampled: Uint8ClampedArray, width: number, height: number, options: BackgroundOptions, grid: CellGrid): BackgroundResult {
  const mask = new Uint8Array(width * height);
  if (options.mode === 'off' || mask.length === 0) return { mask, count: 0, colors: [] };

  const cells = new Cells(sampled, options.tolerance);
  const target = findTarget(cells, width, height, options, grid);
  if (!target) return { mask, count: 0, colors: [] };
  const { set, follow, colors } = target;

  let count = 0;
  if (!options.connectedOnly) {
    for (let i = 0; i < mask.length; i++) {
      if (cells.inSet(i, set)) {
        mask[i] = 1;
        count++;
      }
    }
    return { mask, count, colors };
  }

  // A cell rejected from one neighbour is retried from the others, so the result is the closure of the rule
  // and does not depend on the visiting order.
  const queue: number[] = [];
  for (const seed of target.seeds) {
    if (mask[seed] === 0 && (follow ? cells.opaque(seed) : cells.inSet(seed, set))) {
      mask[seed] = 1;
      queue.push(seed);
    }
  }
  const visit = (from: number, to: number): void => {
    if (mask[to] !== 0 || !(follow ? cells.close(from, to) : cells.inSet(to, set))) return;
    mask[to] = 1;
    queue.push(to);
  };
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    const x = cur % width;
    if (x > 0) visit(cur, cur - 1);
    if (x < width - 1) visit(cur, cur + 1);
    if (cur >= width) visit(cur, cur - width);
    if (cur + width < mask.length) visit(cur, cur + width);
  }
  return { mask, count: queue.length, colors };
}
