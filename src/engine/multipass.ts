/**
 * Multi-pass grid refinement (`grid.recompute: 'multipass'`).
 *
 * The uniform grid (`pixelSize`, offsets) is only a starting point: upscaled or resampled pixel art often has source
 * pixels of different sizes (e.g. widths 5, 6, 7 for a 6x upscale), so uniform cells straddle two source pixels. This
 * module moves the cell edges onto the colour transitions of the source until every cell is "clean" (at least
 * `tolerance` of its pixels belong to one colour), or nothing moves any more, or `maxPasses` is reached.
 *
 * 1. **Labels.** Every source pixel gets a colour label: the nearest of the image's main colours (the main colours of
 *    the uniform cells, merged when closer than a third of the metric's match threshold, anti-aliasing blends of two
 *    of them dropped), or "transparent". Labels make the criterion robust to noise and anti-aliasing: a slightly
 *    blended edge pixel still counts as its nearest colour.
 *    Once the lines below are refined, the labels are computed again from the refined cells (better aligned, so cleaner
 *    main colours) and refinement goes on with the passes left.
 * 2. **Lines** (`adapt: 'lines'`). Each pass refines the column boundaries one by one (each boundary goes to the
 *    position, within half a period, that maximises the pixels belonging to the main colour of the two columns around
 *    it, summed over all rows: a coordinate ascent that never makes the grid worse), then merges slivers of the same
 *    source pixel and splits too-wide mixed columns, then does the same for the rows. The outer edges never give up
 *    pixels of their cell's main colour (what they leave out is not sampled), and otherwise drop foreign strips and
 *    grow over their own colour. Boundaries stay straight lines.
 * 3. **Cells** (`adapt: 'cells'`). After the lines, each cell that is still mixed moves its own four edges
 *    independently (within half a period of the lattice) to maximise its purity; then each clean neighbour of a mixed
 *    cell moves the edge they share the same way, taking back the pixels of its colour the mixed cell gave up. Rows x
 *    columns stay the same.
 * 4. **Extra pixels.** With `preserve-ratio`, columns (or rows) are duplicated where the cells are widest until the
 *    columns / rows ratio matches the uniform grid's again.
 *
 * Every step is deterministic (fixed scan orders, explicit tie-breaks) and linear in the image size per pass.
 */
import type { ColorMetric } from './color-metric';
import type { GridGeometry, MultipassOptions, PixelBuffer, Rgb } from './types';

/** At most this many main colours (labels are Int16, the last label is "transparent"). */
const MAX_COLORS = 255;
const BUCKETS = 1 << 15;

/** Source boundaries of a uniform grid along one axis: `round(offset + k * size)`, clamped to `[0, total]`. */
export function uniformBounds(count: number, offset: number, size: number, total: number): number[] {
  const bounds: number[] = [];
  for (let k = 0; k <= count; k++) bounds.push(Math.min(total, Math.max(0, Math.round(offset + k * size))));
  return bounds;
}

/** One colour label per source pixel, stored twice so that both axes read contiguous lines. */
export interface LabelImage {
  width: number;
  height: number;
  /** `rows[y * width + x]`. */
  rows: Int16Array;
  /** `cols[x * height + y]`. */
  cols: Int16Array;
  /** The main colours: label `i` is `colors[i]`. */
  colors: Rgb[];
  /** Number of labels: the main colours, then one for "transparent" (the last label). */
  count: number;
}

const bucketOf = (r: number, g: number, b: number): number => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

/** Centre colour of a 5-bit bucket. */
const centre = (k: number): [number, number, number] => [((k >> 10) << 3) | 4, (((k >> 5) & 31) << 3) | 4, ((k & 31) << 3) | 4];

/**
 * Whether `c` is within `radiusSq` of `a + t * (b - a)` for `t` in (0, 1/3], where `a` is the colour of `stronger`
 * nearest to `c` and `b` any other colour of `stronger`.
 */
function isBlend(c: Rgb, stronger: readonly Rgb[], metric: ColorMetric, radiusSq: number): boolean {
  if (stronger.length === 0) return false;
  let a = stronger[0];
  for (const s of stronger) if (metric.distSq(c[0], c[1], c[2], s[0], s[1], s[2]) < metric.distSq(c[0], c[1], c[2], a[0], a[1], a[2])) a = s;
  for (const b of stronger) {
    if (b === a) continue;
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    if (len === 0) continue;
    const t = ((c[0] - a[0]) * d[0] + (c[1] - a[1]) * d[1] + (c[2] - a[2]) * d[2]) / len;
    if (t <= 0 || t > 1 / 3) continue;
    const m = [0, 1, 2].map(k => Math.min(255, Math.max(0, Math.round(a[k] + t * d[k]))));
    if (metric.distSq(c[0], c[1], c[2], m[0], m[1], m[2]) <= radiusSq) return true;
  }
  return false;
}

/** Labels every pixel with its nearest main colour (see the module comment). `xs`/`ys` is the uniform grid. */
export function labelPixels(source: PixelBuffer, xs: readonly number[], ys: readonly number[], metric: ColorMetric, alphaThreshold: number): LabelImage {
  const { width, height, data } = source;
  const keys = new Int16Array(width * height);
  for (let p = 0, i = 0; p < keys.length; p++, i += 4) keys[p] = data[i + 3] >= alphaThreshold ? bucketOf(data[i], data[i + 1], data[i + 2]) : -1;

  // Main colour of every uniform cell: the 5-bit bucket whose 3x3x3 neighbourhood holds the most pixels (noise spreads
  // a flat colour over neighbouring buckets; a 1-px anti-aliased edge never outweighs the inside of a cell), then the
  // mean of the cell's pixels in that neighbourhood. A cell less than half opaque has none (as in the sampler).
  const counts = new Int32Array(BUCKETS);
  const stamps = new Int32Array(BUCKETS);
  const cellColors = new Map<number, number>();
  let gen = 0;
  for (let gy = 0; gy + 1 < ys.length; gy++) {
    for (let gx = 0; gx + 1 < xs.length; gx++) {
      gen++;
      let best = -1;
      let bestCount = 0;
      let opaque = 0;
      let total = 0;
      for (let y = ys[gy]; y < ys[gy + 1]; y++) {
        for (let p = y * width + xs[gx], end = y * width + xs[gx + 1]; p < end; p++) {
          total++;
          const k = keys[p];
          if (k < 0) continue;
          opaque++;
          const r5 = k >> 10;
          const g5 = (k >> 5) & 31;
          const b5 = k & 31;
          for (let r = Math.max(0, r5 - 1); r <= Math.min(31, r5 + 1); r++) {
            for (let g = Math.max(0, g5 - 1); g <= Math.min(31, g5 + 1); g++) {
              for (let b = Math.max(0, b5 - 1); b <= Math.min(31, b5 + 1); b++) {
                const n = (r << 10) | (g << 5) | b;
                if (stamps[n] !== gen) {
                  stamps[n] = gen;
                  counts[n] = 0;
                }
                const c = ++counts[n];
                if (c > bestCount || (c === bestCount && n < best)) {
                  bestCount = c;
                  best = n;
                }
              }
            }
          }
        }
      }
      if (best < 0 || opaque * 2 < total) continue;
      const near = (k: number): boolean =>
        k >= 0 && Math.abs((k >> 10) - (best >> 10)) <= 1 && Math.abs(((k >> 5) & 31) - ((best >> 5) & 31)) <= 1 && Math.abs((k & 31) - (best & 31)) <= 1;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let n = 0;
      for (let y = ys[gy]; y < ys[gy + 1]; y++) {
        for (let p = y * width + xs[gx], end = y * width + xs[gx + 1]; p < end; p++) {
          if (!near(keys[p])) continue;
          sr += data[p * 4];
          sg += data[p * 4 + 1];
          sb += data[p * 4 + 2];
          n++;
        }
      }
      const color = (Math.round(sr / n) << 16) | (Math.round(sg / n) << 8) | Math.round(sb / n);
      cellColors.set(color, (cellColors.get(color) ?? 0) + 1);
    }
  }

  if (cellColors.size === 0) {
    // No opaque cell: fall back on the most frequent opaque bucket of the image, if any.
    const freq = new Int32Array(BUCKETS);
    for (let p = 0; p < keys.length; p++) if (keys[p] >= 0) freq[keys[p]]++;
    let best = -1;
    for (let k = 0; k < BUCKETS; k++) if (freq[k] > 0 && (best < 0 || freq[k] > freq[best])) best = k;
    if (best >= 0) {
      const [r, g, b] = centre(best);
      cellColors.set((r << 16) | (g << 8) | b, 1);
    }
  }

  // Main colours: the most frequent cell colours first, each kept unless it is close to one already kept.
  const candidates = Array.from(cellColors).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const radiusSq = metric.matchThresholdSq / 9;
  const kept: Rgb[] = [];
  for (const [color] of candidates) {
    if (kept.length >= MAX_COLORS) break;
    const r = color >> 16;
    const g = (color >> 8) & 255;
    const b = color & 255;
    if (kept.every(c => metric.distSq(r, g, b, c[0], c[1], c[2]) > radiusSq)) kept.push([r, g, b]);
  }
  // Drop anti-aliasing blends: a colour that is a mix of a stronger colour and another kept colour, at most a third of
  // the way (a narrow source pixel darkened on both sides can make such a blend win a cell).
  const reps: Rgb[] = [];
  for (const c of kept) if (!isBlend(c, reps, metric, radiusSq)) reps.push(c);

  const transparent = reps.length;
  const labelOf = new Int16Array(BUCKETS).fill(-1);
  const rows = new Int16Array(width * height);
  const cols = new Int16Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const k = keys[p];
      let label = transparent;
      if (k >= 0) {
        label = labelOf[k];
        if (label < 0) {
          const [r, g, b] = centre(k);
          let bestD = Infinity;
          for (let j = 0; j < reps.length; j++) {
            const d = metric.distSq(r, g, b, reps[j][0], reps[j][1], reps[j][2]);
            if (d < bestD) {
              bestD = d;
              label = j;
            }
          }
          labelOf[k] = label;
        }
      }
      rows[p] = label;
      cols[x * height + y] = label;
    }
  }
  return { width, height, rows, cols, count: reps.length + 1, colors: reps };
}

/** Label counts of one rectangle; `best` is the count of its main label. Reset in O(1) with generation stamps. */
class Histogram {
  private readonly counts: Int32Array;
  private readonly stamps: Int32Array;
  private gen = 0;
  best = 0;
  size = 0;

  constructor(labels: number) {
    this.counts = new Int32Array(labels);
    this.stamps = new Int32Array(labels);
  }

  reset(): void {
    if (++this.gen > 0x3fffffff) {
      this.stamps.fill(0);
      this.gen = 1;
    }
    this.best = 0;
    this.size = 0;
  }

  add(data: Int16Array, start: number, end: number): void {
    const { counts, stamps, gen } = this;
    let best = this.best;
    for (let i = start; i < end; i++) {
      const l = data[i];
      if (stamps[l] !== gen) {
        stamps[l] = gen;
        counts[l] = 0;
      }
      const c = ++counts[l];
      if (c > best) best = c;
    }
    this.best = best;
    this.size += end - start;
  }
}

/**
 * One axis of the label image: line `u` (a source column for the x axis, a row for the y axis) is
 * `data[u * stride .. u * stride + stride)`, indexed by the cross coordinate `v`.
 */
interface Axis {
  data: Int16Array;
  stride: number;
  length: number;
}

function addLines(axis: Axis, hist: Histogram, u0: number, u1: number, v0: number, v1: number): void {
  for (let u = u0; u < u1; u++) hist.add(axis.data, u * axis.stride + v0, u * axis.stride + v1);
}

/** Count of the main label of `[u0, u1) x [v0, v1)`. */
function dominant(axis: Axis, hist: Histogram, u0: number, u1: number, v0: number, v1: number): number {
  hist.reset();
  addLines(axis, hist, u0, u1, v0, v1);
  return hist.best;
}

const isClean = (dominantCount: number, size: number, tolerance: number): boolean => size === 0 || dominantCount >= tolerance * size - 1e-9;

/** Number of `v` in `[v0, v1)` where the label changes between line `b - 1` and line `b` (0 at the image border). */
function transitionsAt(axis: Axis, b: number, v0: number, v1: number): number {
  if (b <= 0 || b >= axis.length) return 0;
  const prev = (b - 1) * axis.stride;
  const next = b * axis.stride;
  let transitions = 0;
  for (let v = v0; v < v1; v++) if (axis.data[prev + v] !== axis.data[next + v]) transitions++;
  return transitions;
}

/**
 * How a one-sided edge (`left` or `right` < 0) is scored.
 * - `outer`: an outer edge of the grid. Pixels it leaves out are not sampled at all, so it maximises the pixels in the
 *   main label of its cell first (it never gives up a pixel of its own colour) and the purity `2 * main - size` second
 *   (it drops a foreign strip, and grows over its own colour only).
 * - `free`: an edge of a free cell (`cells`): the purity alone, so the cell hugs its main colour.
 */
type EdgeScore = 'outer' | 'free';

/**
 * Score of every boundary position `b` in `[lo, hi]` between the cell `[left, b)` and the cell `[b, right)`, summed over
 * the bands of `cross`. With both cells, the score is the number of pixels in the main label of their cell (the two cells
 * always cover the same pixels, so this is the clean-pixel count). With one cell only, see `EdgeScore`.
 * Ties go to the position with the most colour transitions across it (within the bands), so that on a plateau a boundary
 * still snaps onto an edge of the source. Two add-only sweeps (from the left, from the right) keep it linear.
 */
function boundaryScores(axis: Axis, hist: Histogram, cross: readonly number[], left: number, right: number, lo: number, hi: number, edge: EdgeScore = 'outer'): Float64Array {
  const scores = new Float64Array(hi - lo + 1);
  const single = left < 0 || right < 0;
  // Lexicographic (main count, then purity) in one number: the purity is within +/- the image size.
  const weight = single && edge === 'outer' ? 2 * axis.length * axis.stride + 1 : single ? 0 : 1;
  const purity = single ? 1 : 0;
  for (let j = 0; j + 1 < cross.length; j++) {
    const v0 = cross[j];
    const v1 = cross[j + 1];
    if (v1 <= v0) continue;
    if (left >= 0) {
      hist.reset();
      addLines(axis, hist, left, lo, v0, v1);
      for (let b = lo; b <= hi; b++) {
        if (b > lo) addLines(axis, hist, b - 1, b, v0, v1);
        scores[b - lo] += weight * hist.best + purity * (2 * hist.best - hist.size);
      }
    }
    if (right >= 0) {
      hist.reset();
      addLines(axis, hist, hi, right, v0, v1);
      for (let b = hi; b >= lo; b--) {
        if (b < hi) addLines(axis, hist, b, b + 1, v0, v1);
        scores[b - lo] += weight * hist.best + purity * (2 * hist.best - hist.size);
      }
    }
  }
  for (let b = lo; b <= hi; b++) scores[b - lo] = scores[b - lo] * (axis.stride + 1) + transitionsAt(axis, b, cross[0], cross[cross.length - 1]);
  return scores;
}

/** Best position: highest score, then nearest to `current`, then the lower one. */
function pickBest(scores: Float64Array, lo: number, current: number): number {
  let best = lo;
  for (let b = lo + 1; b < lo + scores.length; b++) {
    const d = scores[b - lo] - scores[best - lo];
    if (d > 0 || (d === 0 && Math.abs(b - current) < Math.abs(best - current))) best = b;
  }
  return best;
}

/**
 * One sweep over the boundaries of `bounds` (in place). Returns whether one moved. The outer edges stay within `reach`
 * of their uniform position (`outer`), and do not move while their line is too wide (`minSplit`): it is split first, so
 * an outer edge never drops a whole source pixel because it ties with its neighbour.
 */
function refineBoundaries(
  axis: Axis,
  hist: Histogram,
  bounds: number[],
  cross: readonly number[],
  outer: readonly [number, number],
  minWidth: number,
  reach: number,
  minSplit: number,
): boolean {
  const n = bounds.length - 1;
  let changed = false;
  for (let i = 0; i <= n; i++) {
    const current = bounds[i];
    let lo: number;
    let hi: number;
    if (i === 0 || i === n) {
      if (n === 0 || bounds[n] - bounds[0] === 0 || (i === 0 ? bounds[1] - bounds[0] : bounds[n] - bounds[n - 1]) >= minSplit) continue;
      const anchor = i === 0 ? outer[0] : outer[1];
      lo = i === 0 ? Math.max(0, anchor - reach) : Math.max(anchor - reach, bounds[i - 1] + minWidth);
      hi = i === 0 ? Math.min(anchor + reach, bounds[1] - minWidth) : Math.min(axis.length, anchor + reach);
    } else {
      lo = Math.max(current - reach, bounds[i - 1] + minWidth);
      hi = Math.min(current + reach, bounds[i + 1] - minWidth);
    }
    if (lo > hi || (lo === hi && lo === current)) continue;
    const scores = boundaryScores(axis, hist, cross, i > 0 ? bounds[i - 1] : -1, i < n ? bounds[i + 1] : -1, lo, hi);
    const best = pickBest(scores, lo, current);
    if (best !== current) {
      bounds[i] = best;
      changed = true;
    }
  }
  return changed;
}

/** Per band of `cross`, 1 when the cell `[u0, u1)` of that band is not clean. */
function uncleanBands(axis: Axis, hist: Histogram, u0: number, u1: number, cross: readonly number[], tolerance: number): Uint8Array {
  const flags = new Uint8Array(Math.max(0, cross.length - 1));
  for (let j = 0; j < flags.length; j++) {
    const v0 = cross[j];
    const v1 = cross[j + 1];
    const size = (u1 - u0) * Math.max(0, v1 - v0);
    if (size > 0 && !isClean(dominant(axis, hist, u0, u1, v0, v1), size, tolerance)) flags[j] = 1;
  }
  return flags;
}

const countFlags = (flags: Uint8Array): number => flags.reduce((sum, f) => sum + f, 0);

/**
 * Merges two neighbouring lines that together are at most 1.5 periods wide when the merged line is clean in every band
 * (slivers of the same source pixels), then splits lines at least 1.25 periods wide (two or more source pixels in one
 * line) where a split at the best position fixes at least half of their mixed bands, or, when the split is on a strong
 * colour edge (a quarter of the line changes colour there), leaves a clean half in at least half of them (the other half
 * is split again). In place; returns whether anything changed. A merged line is clean everywhere, so it is never split
 * again: the two steps cannot undo each other.
 */
function splitMerge(axis: Axis, hist: Histogram, bounds: number[], cross: readonly number[], period: number, minWidth: number, tolerance: number): boolean {
  let changed = false;
  const maxMerged = Math.floor(1.5 * period);
  for (let i = 0; i + 2 < bounds.length;) {
    if (bounds[i + 2] - bounds[i] <= maxMerged && countFlags(uncleanBands(axis, hist, bounds[i], bounds[i + 2], cross, tolerance)) === 0) {
      bounds.splice(i + 1, 1);
      changed = true;
    } else {
      i++;
    }
  }
  const minSplit = splitWidth(period, minWidth);
  for (let i = 0; i + 1 < bounds.length;) {
    const a = bounds[i];
    const c = bounds[i + 1];
    if (c - a >= minSplit) {
      const before = countFlags(uncleanBands(axis, hist, a, c, cross, tolerance));
      if (before > 0) {
        const lo = a + minWidth;
        const b = pickBest(boundaryScores(axis, hist, cross, a, c, lo, c - minWidth), lo, (a + c) >> 1);
        const l = uncleanBands(axis, hist, a, b, cross, tolerance);
        const r = uncleanBands(axis, hist, b, c, cross, tolerance);
        let fixed = 0; // mixed bands where both halves are clean
        let improved = 0; // mixed bands where at least one half is clean
        for (let j = 0; j < l.length; j++) {
          if (!(l[j] | r[j])) fixed++;
          if (!(l[j] & r[j])) improved++;
        }
        const span = cross[cross.length - 1] - cross[0];
        const onEdge = transitionsAt(axis, b, cross[0], cross[cross.length - 1]) * 4 >= span;
        if (fixed * 2 >= before || (onEdge && improved * 2 >= before)) {
          bounds.splice(i + 1, 0, b);
          changed = true;
          continue; // the left part may need another split
        }
      }
    }
    i++;
  }
  return changed;
}

/** Lines at least this wide may be split. */
const splitWidth = (period: number, minWidth: number): number => Math.max(2 * minWidth, Math.ceil(1.25 * period));

/** Edge positions of the refinement: a line is at least half a period wide, an edge moves at most half a period. */
function steps(period: number): { minWidth: number; reach: number } {
  const half = Math.max(1, Math.floor(period / 2));
  return { minWidth: half, reach: half };
}

/** Refines `xs`/`ys` (in place) as an irregular grid. Returns the number of passes run. */
function refineLines(
  labels: LabelImage,
  hist: Histogram,
  xs: number[],
  ys: number[],
  outerX: readonly [number, number],
  outerY: readonly [number, number],
  period: number,
  options: MultipassOptions,
  maxPasses: number,
): number {
  const colAxis: Axis = { data: labels.cols, stride: labels.height, length: labels.width };
  const rowAxis: Axis = { data: labels.rows, stride: labels.width, length: labels.height };
  const { minWidth, reach } = steps(period);
  const minSplit = splitWidth(period, minWidth);
  let passes = 0;
  for (let pass = 1; pass <= maxPasses; pass++) {
    passes = pass;
    let changed = refineBoundaries(colAxis, hist, xs, ys, outerX, minWidth, reach, minSplit);
    changed = splitMerge(colAxis, hist, xs, ys, period, minWidth, options.tolerance) || changed;
    changed = refineBoundaries(rowAxis, hist, ys, xs, outerY, minWidth, reach, minSplit) || changed;
    changed = splitMerge(rowAxis, hist, ys, xs, period, minWidth, options.tolerance) || changed;
    if (!changed) break;
  }
  return passes;
}

/** Moves one edge of the cell at `rects[o..o+4)`. `side`: 0 = x0, 1 = y0, 2 = x1, 3 = y1. Returns whether it moved. */
function moveCellEdge(axis: Axis, hist: Histogram, rects: Int32Array, o: number, side: number, base: number, minWidth: number, reach: number): boolean {
  const vertical = side === 0 || side === 2; // an x edge: lines are source columns, the band is [y0, y1)
  const lowIndex = o + (vertical ? 0 : 1);
  const highIndex = o + (vertical ? 2 : 3);
  const band = vertical ? [rects[o + 1], rects[o + 3]] : [rects[o], rects[o + 2]];
  const low = side < 2;
  const current = low ? rects[lowIndex] : rects[highIndex];
  const lo = low ? Math.max(0, base - reach) : Math.max(base - reach, rects[lowIndex] + minWidth);
  const hi = low ? Math.min(base + reach, rects[highIndex] - minWidth) : Math.min(axis.length, base + reach);
  if (lo > hi || (lo === hi && lo === current)) return false;
  const scores = boundaryScores(axis, hist, band, low ? -1 : rects[lowIndex], low ? rects[highIndex] : -1, lo, hi, 'free');
  const best = pickBest(scores, lo, current);
  if (best === current) return false;
  rects[low ? lowIndex : highIndex] = best;
  return true;
}

function rectClean(rowAxis: Axis, hist: Histogram, rects: Int32Array, o: number, tolerance: number): boolean {
  const size = Math.max(0, rects[o + 2] - rects[o]) * Math.max(0, rects[o + 3] - rects[o + 1]);
  return size === 0 || isClean(dominant(rowAxis, hist, rects[o + 1], rects[o + 3], rects[o], rects[o + 2]), size, tolerance);
}

/** Free cells: each mixed cell of the `xs`/`ys` lattice moves its own edges. Returns the rectangles and the passes run. */
function refineCells(
  labels: LabelImage,
  hist: Histogram,
  xs: readonly number[],
  ys: readonly number[],
  period: number,
  options: MultipassOptions,
): { rects: Int32Array; passes: number } {
  const colAxis: Axis = { data: labels.cols, stride: labels.height, length: labels.width };
  const rowAxis: Axis = { data: labels.rows, stride: labels.width, length: labels.height };
  const { minWidth, reach } = steps(period);
  const cols = xs.length - 1;
  const rows = ys.length - 1;
  const rects = new Int32Array(cols * rows * 4);
  const mixed = new Uint8Array(cols * rows);
  const basesOf = (gx: number, gy: number): number[] => [xs[gx], ys[gy], xs[gx + 1], ys[gy + 1]];
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const o = (gy * cols + gx) * 4;
      rects.set(basesOf(gx, gy), o);
      mixed[gy * cols + gx] = rectClean(rowAxis, hist, rects, o, options.tolerance) ? 0 : 1;
    }
  }
  /** Moves the given edges of a cell until none moves (at most `maxPasses` rounds). Returns the rounds run. */
  const settle = (gx: number, gy: number, sides: readonly number[]): number => {
    const o = (gy * cols + gx) * 4;
    const bases = basesOf(gx, gy);
    let rounds = 0;
    for (let pass = 1; pass <= options.maxPasses; pass++) {
      rounds = pass;
      let moved = false;
      for (const side of sides) moved = moveCellEdge(side === 0 || side === 2 ? colAxis : rowAxis, hist, rects, o, side, bases[side], minWidth, reach) || moved;
      if (!moved) break;
    }
    return rounds;
  };
  let passes = 0;
  // Mixed cells move their four edges.
  for (let gy = 0; gy < rows; gy++) for (let gx = 0; gx < cols; gx++) if (mixed[gy * cols + gx]) passes = Math.max(passes, settle(gx, gy, [0, 1, 2, 3]));
  // A clean cell next to a mixed one moves the edge it shares with it, so that it takes back the pixels of its colour
  // the mixed cell gave up (otherwise they would be left to whichever cell the lattice puts there).
  const NEIGHBOURS = [
    [0, -1, 0],
    [1, 0, -1],
    [2, 1, 0],
    [3, 0, 1],
  ] as const;
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      if (mixed[gy * cols + gx]) continue;
      const sides = NEIGHBOURS.filter(([, dx, dy]) => {
        const nx = gx + dx;
        const ny = gy + dy;
        return nx >= 0 && ny >= 0 && nx < cols && ny < rows && mixed[ny * cols + nx] === 1;
      }).map(([side]) => side);
      if (sides.length > 0) passes = Math.max(passes, settle(gx, gy, sides));
    }
  }
  return { rects, passes };
}

/** How many duplicates each line gets so that there are `target` lines: one at a time, to the widest part (ties: first). */
function planDuplicates(bounds: readonly number[], target: number): Int32Array {
  const n = bounds.length - 1;
  const dups = new Int32Array(n);
  for (let added = n; added < target; added++) {
    let best = 0;
    let bestWidth = -1;
    for (let i = 0; i < n; i++) {
      const w = (bounds[i + 1] - bounds[i]) / (dups[i] + 1);
      if (w > bestWidth) {
        bestWidth = w;
        best = i;
      }
    }
    dups[best]++;
  }
  return dups;
}

/** Splits `[a, b)` in `parts` near-equal parts: start of part `k`. */
const partStart = (a: number, b: number, parts: number, k: number): number => a + Math.round((k * (b - a)) / parts);

/** Expanded boundaries, the refined line behind each output line, and the inserted output lines. */
function expandLines(bounds: readonly number[], dups: Int32Array): { bounds: number[]; map: Int32Array; inserted: number[] } {
  const out: number[] = [];
  const map: number[] = [];
  const inserted: number[] = [];
  for (let i = 0; i + 1 < bounds.length; i++) {
    const parts = dups[i] + 1;
    for (let k = 0; k < parts; k++) {
      if (k > 0) inserted.push(out.length);
      out.push(partStart(bounds[i], bounds[i + 1], parts, k));
      map.push(i);
    }
  }
  out.push(bounds[bounds.length - 1]);
  return { bounds: out, map: Int32Array.from(map), inserted };
}

/** Result of `refineGrid`: the output geometry, and what to sample for it. */
export interface RefinedGrid {
  geometry: GridGeometry;
  /** Output grid size (with duplicates). */
  width: number;
  height: number;
  /** Refined cells to sample (before duplication): `sampleWidth x sampleHeight`, 4 integers per cell `[x0, y0, x1, y1]`. */
  sampleWidth: number;
  sampleHeight: number;
  sampleRects: Int32Array;
  /** Output column -> refined column, output row -> refined row. */
  colMap: Int32Array;
  rowMap: Int32Array;
}

/**
 * Refines the uniform grid of `uniformWidth x uniformHeight` cells (`pixelSize`, offsets) for `options` (see the module
 * comment). Pure and deterministic.
 */
export function refineGrid(
  source: PixelBuffer,
  grid: { pixelSize: number; offsetX: number; offsetY: number },
  uniformWidth: number,
  uniformHeight: number,
  options: MultipassOptions,
  metric: ColorMetric,
  alphaThreshold: number,
): RefinedGrid {
  const xs = uniformBounds(uniformWidth, grid.offsetX, grid.pixelSize, source.width);
  const ys = uniformBounds(uniformHeight, grid.offsetY, grid.pixelSize, source.height);
  const outerX: [number, number] = [xs[0], xs[xs.length - 1]];
  const outerY: [number, number] = [ys[0], ys[ys.length - 1]];
  // Lines from the uniform grid's labels, then again from the labels of the refined lattice: its cells are better
  // aligned on the source pixels, so its main colours are cleaner (fewer anti-aliasing blends).
  let labels = labelPixels(source, xs, ys, metric, alphaThreshold);
  let hist = new Histogram(labels.count);
  let passes = refineLines(labels, hist, xs, ys, outerX, outerY, grid.pixelSize, options, options.maxPasses);
  labels = labelPixels(source, xs, ys, metric, alphaThreshold);
  hist = new Histogram(labels.count);
  if (passes < options.maxPasses) passes += refineLines(labels, hist, xs, ys, outerX, outerY, grid.pixelSize, options, options.maxPasses - passes);
  const cols = xs.length - 1;
  const rows = ys.length - 1;
  let rects: Int32Array;
  if (options.adapt === 'cells') {
    const cells = refineCells(labels, hist, xs, ys, grid.pixelSize, options);
    rects = cells.rects;
    passes += cells.passes;
  } else {
    rects = new Int32Array(cols * rows * 4);
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) rects.set([xs[gx], ys[gy], xs[gx + 1], ys[gy + 1]], (gy * cols + gx) * 4);
    }
  }

  // Cleanliness of every refined cell.
  const rowAxis: Axis = { data: labels.rows, stride: labels.width, length: labels.height };
  const unclean = new Uint8Array(cols * rows);
  for (let i = 0; i < unclean.length; i++) unclean[i] = rectClean(rowAxis, hist, rects, i * 4, options.tolerance) ? 0 : 1;

  // Extra pixels: back to the uniform grid's columns / rows ratio, duplicating where the cells are widest.
  let targetCols = cols;
  let targetRows = rows;
  if (options.extra === 'preserve-ratio' && uniformWidth > 0 && uniformHeight > 0) {
    if (cols * uniformHeight < rows * uniformWidth) targetCols = Math.min(xs[cols] - xs[0], Math.round((rows * uniformWidth) / uniformHeight));
    else if (cols * uniformHeight > rows * uniformWidth) targetRows = Math.min(ys[rows] - ys[0], Math.round((cols * uniformHeight) / uniformWidth));
  }
  const xOut = expandLines(xs, planDuplicates(xs, targetCols));
  const yOut = expandLines(ys, planDuplicates(ys, targetRows));
  const width = xOut.map.length;
  const height = yOut.map.length;

  let uncleanCells = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) uncleanCells += unclean[yOut.map[y] * cols + xOut.map[x]];

  let cellRects: Int32Array | null = null;
  if (options.adapt === 'cells') {
    // Each output cell: its refined cell's rectangle, split like its column / row when it is (or has) a duplicate.
    const firstOf = (map: Int32Array, i: number): number => {
      let k = i;
      while (k > 0 && map[k - 1] === map[i]) k--;
      return k;
    };
    const partsOf = (map: Int32Array, first: number): number => {
      let k = first;
      while (k < map.length && map[k] === map[first]) k++;
      return k - first;
    };
    cellRects = new Int32Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      const fy = firstOf(yOut.map, y);
      const py = partsOf(yOut.map, fy);
      for (let x = 0; x < width; x++) {
        const fx = firstOf(xOut.map, x);
        const px = partsOf(xOut.map, fx);
        const s = (yOut.map[y] * cols + xOut.map[x]) * 4;
        const o = (y * width + x) * 4;
        cellRects[o] = partStart(rects[s], rects[s + 2], px, x - fx);
        cellRects[o + 1] = partStart(rects[s + 1], rects[s + 3], py, y - fy);
        cellRects[o + 2] = partStart(rects[s], rects[s + 2], px, x - fx + 1);
        cellRects[o + 3] = partStart(rects[s + 1], rects[s + 3], py, y - fy + 1);
      }
    }
  }

  return {
    geometry: {
      kind: options.adapt,
      xs: xOut.bounds,
      ys: yOut.bounds,
      cells: cellRects,
      insertedColumns: xOut.inserted,
      insertedRows: yOut.inserted,
      passes,
      uncleanCells,
    },
    width,
    height,
    sampleWidth: cols,
    sampleHeight: rows,
    sampleRects: rects,
    colMap: xOut.map,
    rowMap: yOut.map,
  };
}

/**
 * Cleanliness of the cells of a geometry, for diagnostics and tests: the number of cells (`xs`/`ys` lattice, or
 * `cells` rectangles when present) whose main colour covers less than `tolerance` of them. Labels as in `refineGrid`,
 * with the main colours taken from the cells of the `xs`/`ys` lattice.
 */
export function countUncleanCells(
  source: PixelBuffer,
  geometry: Pick<GridGeometry, 'xs' | 'ys' | 'cells'>,
  tolerance: number,
  metric: ColorMetric,
  alphaThreshold: number,
): number {
  const { xs, ys, cells } = geometry;
  const labels = labelPixels(source, xs, ys, metric, alphaThreshold);
  const hist = new Histogram(labels.count);
  const rowAxis: Axis = { data: labels.rows, stride: labels.width, length: labels.height };
  const cols = xs.length - 1;
  const rows = ys.length - 1;
  const rects = cells ?? new Int32Array(cols * rows * 4);
  if (!cells) {
    for (let gy = 0; gy < rows; gy++) for (let gx = 0; gx < cols; gx++) rects.set([xs[gx], ys[gy], xs[gx + 1], ys[gy + 1]], (gy * cols + gx) * 4);
  }
  let unclean = 0;
  for (let o = 0; o < rects.length; o += 4) if (!rectClean(rowAxis, hist, rects, o, tolerance)) unclean++;
  return unclean;
}
