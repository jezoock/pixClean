/**
 * Multi-pass grid refinement (`grid.recompute: 'multipass'`).
 *
 * The uniform grid (`pixelSize`, offsets) is only a starting point: upscaled or resampled pixel art often has source
 * pixels of different sizes (e.g. widths 5, 6, 7 for a 6x upscale), so uniform cells straddle two source pixels. This
 * module puts the cell edges on the colour edges of the source, so that no source pixel bleeds into a neighbouring cell.
 *
 * 1. **Labels.** Every source pixel gets a colour label: the nearest of the image's main colours (the main colours of
 *    the grid's cells, merged when closer than half the metric's match threshold, anti-aliasing blends of two of them
 *    dropped), or "transparent".
 * 2. **Edge evidence.** Along each axis, a source pixel votes for the boundary just before it when the colour step there
 *    is the steepest of its neighbourhood (a local maximum of the colour distance between neighbouring pixels, above a
 *    fifth of the match threshold) and the labels on both sides of that neighbourhood differ. A blurred edge votes once,
 *    on its steepest step; noise, JPEG blocks and ringing inside one colour do not vote (same label on both sides).
 * 3. **Lines** (`adapt: 'lines'`). For each axis, the boundaries are chosen together by dynamic programming: they
 *    maximise the votes they sit on, every column being half a period to 1.5 periods wide, with a mild preference for
 *    widths near the period (it only decides where the source shows no edge). Stretches without any edge (a transparent
 *    margin, a flat band) get the fewest columns that are no wider than the widest column seen elsewhere, evenly spaced:
 *    no line is drawn without evidence unless a cell would otherwise be wider than a real one. Pass 1 starts from
 *    `pixelSize`; each further pass labels the pixels again from the refined cells and uses the measured period of each
 *    axis, until the lines stop moving or `maxPasses` is reached. Linear in the image size per pass.
 * 4. **Cells** (`adapt: 'cells'`). After the lines, each cell that is still mixed moves its own four edges independently
 *    (within half a period of the lattice) onto the edges its own band of pixels shows; then each clean neighbour of a
 *    mixed cell moves the edge they share the same way. Rows x columns stay the same.
 * 5. **Extra pixels.** With `preserve-ratio`, columns (or rows) are duplicated where the cells are widest until the
 *    columns / rows ratio matches the ratio of the source area the grid covers (within rounding).
 * 6. **Mixed cells.** A cell is mixed when less than `tolerance` of its pixels are of its main colour. A pixel of another
 *    label still counts as the main colour when its colour is within two thirds of the match threshold of it (noise and
 *    compression swap such near-identical colours pixel by pixel), when it is isolated (no pixel of its label next to it
 *    in the cell: a mislabelled noise pixel), or when it lies on the cell's outer ring and is not the colour of the cell
 *    beyond that side (the main colour of the band outside, as deep as half the cell): that is the blur fringe of a
 *    well-placed edge, a blend that often looks like a third colour. A strip of the neighbouring source pixel inside the
 *    cell (a real overflow, even one pixel wide) has the colour of the neighbour, so it counts. `uncleanCells` is that
 *    count on the final geometry (after `preserve-ratio`), exactly what `countUncleanCells` gives for it.
 *
 * Every step is deterministic (fixed scan orders, explicit tie-breaks).
 */
import type { ColorMetric } from './color-metric';
import type { GridGeometry, MultipassOptions, PixelBuffer, Rgb } from './types';

/** At most this many main colours (labels are Int16, the last label is "transparent"). */
const MAX_COLORS = 255;
const BUCKETS = 1 << 15;

/** Colour steps below this share of the metric's match threshold are not edges. */
const EDGE_THRESHOLD = 0.2;
/** Squared normalised distance of an opaque / transparent step (twice the match threshold). */
const ALPHA_EDGE = 4;
/** Weight of the width prior, per cross line that shows an edge: `kappa * ((width - period) / period)^2`. */
const PRIOR_WEIGHT = 0.1;
/** Cost of a line, in votes: between two equally good placements, fewer lines. */
const LINE_COST = 0.5;
/** A line is supported by the source when at least this many pixels vote for it. */
const MIN_SUPPORT = 2;
/** Main colours closer than this share of the match threshold are one colour for the mixed-cell criterion. */
const SAME_COLOR = 2 / 3;

/** Source boundaries of a uniform grid along one axis: `round(offset + k * size)`, clamped to `[0, total]`. */
export function uniformBounds(count: number, offset: number, size: number, total: number): number[] {
  const bounds: number[] = [];
  for (let k = 0; k <= count; k++) bounds.push(Math.min(total, Math.max(0, Math.round(offset + k * size))));
  return bounds;
}

/** One colour label per source pixel. */
export interface LabelImage {
  width: number;
  height: number;
  /** `rows[y * width + x]`. */
  rows: Int16Array;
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

/** Labels every pixel with its nearest main colour (see the module comment). `xs`/`ys` is the grid the colours come from. */
export function labelPixels(source: PixelBuffer, xs: readonly number[], ys: readonly number[], metric: ColorMetric, alphaThreshold: number): LabelImage {
  const { width, height, data } = source;
  const keys = new Int16Array(width * height);
  for (let p = 0, i = 0; p < keys.length; p++, i += 4) keys[p] = data[i + 3] >= alphaThreshold ? bucketOf(data[i], data[i + 1], data[i + 2]) : -1;

  // Main colour of every cell: the 5-bit bucket whose 3x3x3 neighbourhood holds the most pixels (noise spreads a flat
  // colour over neighbouring buckets; a 1-px anti-aliased edge never outweighs the inside of a cell), then the mean of
  // the cell's pixels in that neighbourhood. A cell less than half opaque has none (as in the sampler).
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

  // Main colours: the most frequent cell colours first, each kept unless it is close to one already kept (half the
  // match threshold: two colours that close are one colour to the eye, and noise mixes them up pixel by pixel).
  const candidates = Array.from(cellColors).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const radiusSq = metric.matchThresholdSq / 4;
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
  const blendRadiusSq = metric.matchThresholdSq / 9;
  const reps: Rgb[] = [];
  for (const c of kept) if (!isBlend(c, reps, metric, blendRadiusSq)) reps.push(c);

  const transparent = reps.length;
  const labelOf = new Int16Array(BUCKETS).fill(-1);
  const rows = new Int16Array(width * height);
  for (let p = 0; p < rows.length; p++) {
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
  }
  return { width, height, rows, count: reps.length + 1, colors: reps };
}

/**
 * Edge votes along one axis. `votes[y * width + x]` is 1 when the source has an edge just before pixel `(x, y)` along
 * the axis (between `x - 1` and `x` for axis 0, between `y - 1` and `y` for axis 1). `profile[b]` is the number of votes
 * of boundary `b` (all the pixels of line `b`), `active` the number of cross lines with at least one vote.
 */
export interface EdgeEvidence {
  votes: Uint8Array;
  profile: Float64Array;
  active: number;
}

/**
 * Edge votes (see the module comment): the colour step between neighbouring pixels must be a local maximum along the
 * axis and above `EDGE_THRESHOLD` of the match threshold, and the labels `gate` pixels before and `gate - 1` after the
 * boundary must differ (2 when source pixels are at least 3 px wide, so that a lone mislabelled pixel never votes).
 */
export function edgeEvidence(source: PixelBuffer, labels: LabelImage, metric: ColorMetric, alphaThreshold: number, axis: 0 | 1, gate: number): EdgeEvidence {
  const { width, height, data } = source;
  const along = axis === 0 ? width : height;
  const across = axis === 0 ? height : width;
  const step = axis === 0 ? 1 : width;
  const votes = new Uint8Array(width * height);
  const profile = new Float64Array(along + 1);
  const g = new Float64Array(along + 1);
  const norm = 1 / metric.matchThresholdSq;
  const minStep = EDGE_THRESHOLD * EDGE_THRESHOLD;
  const lab = labels.rows;
  let active = 0;
  for (let v = 0; v < across; v++) {
    const base = axis === 0 ? v * width : v;
    for (let b = 1; b < along; b++) {
      const p = base + (b - 1) * step;
      const q = p + step;
      const pa = data[p * 4 + 3] >= alphaThreshold;
      const qa = data[q * 4 + 3] >= alphaThreshold;
      g[b] = !pa && !qa ? 0 : pa !== qa ? ALPHA_EDGE : metric.distSq(data[p * 4], data[p * 4 + 1], data[p * 4 + 2], data[q * 4], data[q * 4 + 1], data[q * 4 + 2]) * norm;
    }
    let any = false;
    for (let b = 1; b < along; b++) {
      const gb = g[b];
      if (gb < minStep || gb < g[b - 1] || gb <= g[b + 1]) continue;
      if (lab[base + Math.max(0, b - gate) * step] === lab[base + Math.min(along - 1, b + gate - 1) * step]) continue;
      votes[base + b * step] = 1;
      profile[b]++;
      any = true;
    }
    if (any) active++;
  }
  return { votes, profile, active };
}

/** Where the lines of one axis may go. */
interface AxisPlan {
  /** Image size along the axis. */
  length: number;
  /** The grid lies within `[d0, d1]`. */
  d0: number;
  d1: number;
  /** Period (expected width). */
  period: number;
  /** Allowed widths. */
  wLo: number;
  wHi: number;
}

/** Allowed widths for a period: half a period to 1.5 periods (1 px at least; exactly 1 for a 1 px period). */
function widthRange(period: number): { wLo: number; wHi: number } {
  const wLo = Math.max(1, Math.round(period / 2));
  return { wLo, wHi: Math.max(wLo, Math.floor(1.5 * period)) };
}

/**
 * Optimal lines of one axis (see the module comment): the lines `d0 <= l0 < l1 < ... <= d1` with widths in
 * `[wLo, wHi]` that maximise `sum(profile[l] - LINE_COST) - kappa * sum(((w - period) / period)^2)`. A line on the image
 * border costs nothing. A strip narrower than `wLo` may be left out at either end (a partial cell, as in the uniform
 * grid), at a tiny cost per pixel so that, all else equal, pixels are kept. Exact, O((d1 - d0) * (wHi - wLo + 1)).
 */
function solveLines(profile: Float64Array, plan: AxisPlan, kappa: number): number[] {
  const { length, d0, d1, period, wLo, wHi } = plan;
  const n = d1 - d0;
  if (n <= wLo) return [d0, d1];
  const gain = (b: number): number => (b <= 0 || b >= length ? 0 : profile[b] - LINE_COST);
  const costs = new Float64Array(wHi - wLo + 1);
  for (let w = wLo; w <= wHi; w++) costs[w - wLo] = kappa * ((w - period) / period) ** 2;
  const drop = 1e-3;
  const best = new Float64Array(n + 1).fill(-Infinity);
  const from = new Int32Array(n + 1).fill(-1);
  for (let s = 0; s < wLo; s++) best[s] = gain(d0 + s) - drop * s;
  for (let i = wLo; i <= n; i++) {
    const g = gain(d0 + i);
    for (let w = wLo; w <= wHi && w <= i; w++) {
      const prev = best[i - w];
      if (prev === -Infinity) continue;
      const score = prev + g - costs[w - wLo];
      if (score > best[i]) {
        best[i] = score;
        from[i] = i - w;
      }
    }
  }
  let end = -1;
  let endScore = -Infinity;
  for (let e = n; e > n - wLo && e >= wLo; e--) {
    const score = best[e] - drop * (n - e);
    if (from[e] >= 0 && score > endScore) {
      endScore = score;
      end = e;
    }
  }
  if (end < 0) return [d0, d1];
  const lines: number[] = [];
  for (let i = end; i >= 0; i = from[i]) {
    lines.push(d0 + i);
    if (from[i] < 0) break;
  }
  return lines.reverse();
}

/** Widths of the cells whose two lines the source supports (image borders count as support). */
function supportedWidths(lines: readonly number[], profile: Float64Array, length: number): number[] {
  const supported = (b: number): boolean => b <= 0 || b >= length || profile[b] >= MIN_SUPPORT;
  const widths: number[] = [];
  for (let i = 0; i + 1 < lines.length; i++) if (supported(lines[i]) && supported(lines[i + 1])) widths.push(lines[i + 1] - lines[i]);
  return widths;
}

/** Widths within 25 % of their median (sorted), or none. */
function typicalWidths(widths: readonly number[]): number[] {
  if (widths.length === 0) return [];
  const sorted = [...widths].sort((a, b) => a - b);
  const median = sorted[sorted.length >> 1];
  return sorted.filter(w => w >= 0.75 * median && w <= 1.25 * median);
}

/**
 * Stretches without any edge between two supported lines (or a supported line and an end of the grid), wider than one
 * cell, get the fewest cells no wider than `widest`, evenly spaced (in place).
 */
function respaceBlank(lines: number[], profile: Float64Array, length: number, widest: number, wHi: number): void {
  const supported = (b: number): boolean => profile[b] >= MIN_SUPPORT;
  const anchors: number[] = [];
  for (let i = 0; i < lines.length; i++) if (i === 0 || i === lines.length - 1 || (lines[i] > 0 && lines[i] < length && supported(lines[i]))) anchors.push(lines[i]);
  const out: number[] = [];
  for (let k = 0; k + 1 < anchors.length; k++) {
    const a = anchors[k];
    const b = anchors[k + 1];
    out.push(a);
    let blank = b - a > wHi;
    for (let x = a + 1; blank && x < b; x++) if (profile[x] >= MIN_SUPPORT) blank = false;
    if (blank) {
      const parts = Math.ceil((b - a) / widest);
      for (let j = 1; j < parts; j++) out.push(a + Math.round((j * (b - a)) / parts));
    } else {
      for (const l of lines) if (l > a && l < b) out.push(l);
    }
  }
  out.push(anchors[anchors.length - 1]);
  lines.length = 0;
  lines.push(...out);
}

/** The grid's extent along one axis: the image, or the user's uniform grid (+/- half a period) when it skips a whole period or more. */
function extent(uniform: readonly number[], length: number, period: number): [number, number] {
  const half = Math.floor(period / 2);
  const d0 = uniform[0] < period ? 0 : Math.max(0, uniform[0] - half);
  const last = uniform[uniform.length - 1];
  const d1 = length - last < period ? length : Math.min(length, last + half);
  return [d0, Math.max(d0, d1)];
}

/** One axis of one pass: the lines, and the period they show. */
function refineAxis(evidence: EdgeEvidence, length: number, range: [number, number], period: number): { lines: number[]; period: number } {
  const { wLo, wHi } = widthRange(period);
  const kappa = PRIOR_WEIGHT * Math.max(1, evidence.active);
  const lines = solveLines(evidence.profile, { length, d0: range[0], d1: range[1], period, wLo, wHi }, kappa);
  const typical = typicalWidths(supportedWidths(lines, evidence.profile, length));
  const widest = typical.length >= 3 ? Math.min(wHi, Math.max(wLo, typical[typical.length - 1])) : Math.max(wLo, Math.round(period));
  respaceBlank(lines, evidence.profile, length, widest, wHi);
  const measured = typical.length >= 3 ? typical.reduce((s, w) => s + w, 0) / typical.length : period;
  return { lines, period: measured };
}

const sameLines = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** Gate distance of the edge votes for a period: 2 px when source pixels are at least 3 px wide. */
const gateFor = (period: number): number => (period >= 3 ? 2 : 1);

/** Labels and edge votes computed from a lattice (reused when that lattice is the final one). */
interface LatticeData {
  xs: readonly number[];
  ys: readonly number[];
  labels: LabelImage;
  votes: [Uint8Array, Uint8Array];
}

/**
 * Refines the lines of both axes (see the module comment). Returns the lines, the passes run, the period each axis
 * shows, and the labels and votes of the last pass (computed from the lattice before it: the final one when it converged).
 */
function refineLines(
  source: PixelBuffer,
  uniformXs: readonly number[],
  uniformYs: readonly number[],
  pixelSize: number,
  maxPasses: number,
  metric: ColorMetric,
  alphaThreshold: number,
): { xs: number[]; ys: number[]; passes: number; periods: [number, number]; last: LatticeData } {
  const rangeX = extent(uniformXs, source.width, pixelSize);
  const rangeY = extent(uniformYs, source.height, pixelSize);
  let xs = [...uniformXs];
  let ys = [...uniformYs];
  let periods: [number, number] = [pixelSize, pixelSize];
  let passes = 0;
  let last: LatticeData | null = null;
  for (let pass = 1; pass <= maxPasses; pass++) {
    passes = pass;
    const labels = labelPixels(source, xs, ys, metric, alphaThreshold);
    const ex = edgeEvidence(source, labels, metric, alphaThreshold, 0, gateFor(periods[0]));
    const ey = edgeEvidence(source, labels, metric, alphaThreshold, 1, gateFor(periods[1]));
    last = { xs, ys, labels, votes: [ex.votes, ey.votes] };
    const x = refineAxis(ex, source.width, rangeX, periods[0]);
    const y = refineAxis(ey, source.height, rangeY, periods[1]);
    const done = pass > 1 && sameLines(x.lines, xs) && sameLines(y.lines, ys);
    xs = x.lines;
    ys = y.lines;
    periods = [x.period, y.period];
    if (done) break;
  }
  return { xs, ys, passes, periods, last: last! };
}

/** Labels and votes of the lattice `xs`/`ys`: `known` when it was computed from that lattice, else computed again. */
function latticeData(
  source: PixelBuffer,
  xs: readonly number[],
  ys: readonly number[],
  periods: [number, number],
  known: LatticeData,
  metric: ColorMetric,
  alphaThreshold: number,
): LatticeData {
  if (sameLines(known.xs, xs) && sameLines(known.ys, ys)) return known;
  const labels = labelPixels(source, xs, ys, metric, alphaThreshold);
  const votes: [Uint8Array, Uint8Array] = [
    edgeEvidence(source, labels, metric, alphaThreshold, 0, gateFor(periods[0])).votes,
    edgeEvidence(source, labels, metric, alphaThreshold, 1, gateFor(periods[1])).votes,
  ];
  return { xs, ys, labels, votes };
}

/** Label counts of a rectangle, reset in O(1) with generation stamps. */
class Histogram {
  private readonly counts: Int32Array;
  private readonly stamps: Int32Array;
  private gen = 0;

  constructor(labels: number) {
    this.counts = new Int32Array(labels);
    this.stamps = new Int32Array(labels);
  }

  /** The most frequent label of `[x0, x1) x [y0, y1)` (ties: the lowest), or -1 when empty. */
  main(rows: Int16Array, width: number, x0: number, y0: number, x1: number, y1: number): number {
    if (++this.gen > 0x3fffffff) {
      this.stamps.fill(0);
      this.gen = 1;
    }
    const { counts, stamps, gen } = this;
    let best = -1;
    let bestCount = 0;
    for (let y = y0; y < y1; y++) {
      for (let p = y * width + x0, end = y * width + x1; p < end; p++) {
        const l = rows[p];
        if (stamps[l] !== gen) {
          stamps[l] = gen;
          counts[l] = 0;
        }
        const c = ++counts[l];
        if (c > bestCount || (c === bestCount && l < best)) {
          bestCount = c;
          best = l;
        }
      }
    }
    return best;
  }
}

/**
 * Labels that count as one colour for the mixed-cell criterion: equal, or both opaque and closer than `SAME_COLOR` of
 * the metric's match threshold (noise and compression swap such colours pixel by pixel). `same[a * count + b]`.
 */
function sameColorTable(labels: LabelImage, metric: ColorMetric): Uint8Array {
  const { colors, count } = labels;
  const same = new Uint8Array(count * count);
  const limit = SAME_COLOR * SAME_COLOR * metric.matchThresholdSq;
  for (let a = 0; a < count; a++) {
    same[a * count + a] = 1;
    for (let b = 0; b < colors.length && a < colors.length; b++) {
      if (a !== b && metric.distSq(colors[a][0], colors[a][1], colors[a][2], colors[b][0], colors[b][1], colors[b][2]) <= limit) same[a * count + b] = 1;
    }
  }
  return same;
}

/** What the mixed-cell criterion needs: the labels, which labels are one colour, and a histogram. */
interface Criterion {
  labels: LabelImage;
  same: Uint8Array;
  hist: Histogram;
}

function criterionOf(labels: LabelImage, metric: ColorMetric): Criterion {
  return { labels, same: sameColorTable(labels, metric), hist: new Histogram(labels.count) };
}

/**
 * Pixels of `[x0, x1) x [y0, y1)` that are not of its main colour (see the module comment). A pixel of another colour
 * counts unless it is isolated in the cell (no 4-neighbour of its label inside), or it lies on the cell's outer ring and
 * is not the colour of what lies beyond that side: the main colour of the band outside it, as deep as half the cell (the
 * neighbouring source pixel, not its own blur fringe). A ring pixel on the image border only (nothing outside) counts.
 */
function foreignPixels({ labels, same, hist }: Criterion, x0: number, y0: number, x1: number, y1: number): number {
  const { rows, width, height, count } = labels;
  if (x1 <= x0 || y1 <= y0) return 0;
  const main = hist.main(rows, width, x0, y0, x1, y1);
  const deepX = Math.max(1, (x1 - x0) >> 1);
  const deepY = Math.max(1, (y1 - y0) >> 1);
  // Colour beyond each side (-1: the image border).
  const left = x0 > 0 ? hist.main(rows, width, Math.max(0, x0 - deepX), y0, x0, y1) : -1;
  const right = x1 < width ? hist.main(rows, width, x1, y0, Math.min(width, x1 + deepX), y1) : -1;
  const top = y0 > 0 ? hist.main(rows, width, x0, Math.max(0, y0 - deepY), x1, y0) : -1;
  const bottom = y1 < height ? hist.main(rows, width, x0, y1, x1, Math.min(height, y1 + deepY)) : -1;
  let foreign = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = y * width + x;
      const l = rows[p];
      const row = l * count;
      if (same[row + main]) continue;
      if (!((x > x0 && rows[p - 1] === l) || (x + 1 < x1 && rows[p + 1] === l) || (y > y0 && rows[p - width] === l) || (y + 1 < y1 && rows[p + width] === l))) continue;
      const onLeft = x === x0 && left >= 0;
      const onRight = x === x1 - 1 && right >= 0;
      const onTop = y === y0 && top >= 0;
      const onBottom = y === y1 - 1 && bottom >= 0;
      if (
        (onLeft || onRight || onTop || onBottom) &&
        !((onLeft && same[row + left]) || (onRight && same[row + right]) || (onTop && same[row + top]) || (onBottom && same[row + bottom]))
      ) {
        continue;
      }
      foreign++;
    }
  }
  return foreign;
}

/** Whether a rectangle is mixed: its foreign pixels are more than `1 - tolerance` of it. */
function isMixed(criterion: Criterion, x0: number, y0: number, x1: number, y1: number, tolerance: number): boolean {
  const { width, height } = criterion.labels;
  const cx0 = Math.max(0, x0);
  const cy0 = Math.max(0, y0);
  const cx1 = Math.min(width, x1);
  const cy1 = Math.min(height, y1);
  const size = Math.max(0, cx1 - cx0) * Math.max(0, cy1 - cy0);
  return size > 0 && size - foreignPixels(criterion, cx0, cy0, cx1, cy1) < tolerance * size - 1e-9;
}

/**
 * Moves one edge of the cell at `rects[o..o+4)` onto the strongest edge of its band, within `reach` of `base`.
 * `side`: 0 = x0, 1 = y0, 2 = x1, 3 = y1. Ties go to the current position, then the nearest to it, then the lower one.
 */
function moveCellEdge(votes: Uint8Array, width: number, length: number, rects: Int32Array, o: number, side: number, base: number, minWidth: number, reach: number): boolean {
  const vertical = side === 0 || side === 2; // an x edge: the band is [y0, y1)
  const lowIndex = o + (vertical ? 0 : 1);
  const highIndex = o + (vertical ? 2 : 3);
  const v0 = vertical ? rects[o + 1] : rects[o];
  const v1 = vertical ? rects[o + 3] : rects[o + 2];
  const low = side < 2;
  const current = low ? rects[lowIndex] : rects[highIndex];
  const lo = low ? Math.max(0, base - reach) : Math.max(base - reach, rects[lowIndex] + minWidth);
  const hi = low ? Math.min(base + reach, rects[highIndex] - minWidth) : Math.min(length, base + reach);
  if (lo > hi) return false;
  const score = (b: number): number => {
    if (b <= 0 || b >= length) return 0;
    let s = 0;
    for (let v = v0; v < v1; v++) s += vertical ? votes[v * width + b] : votes[b * width + v];
    return s;
  };
  let best = current >= lo && current <= hi ? current : lo;
  let bestScore = score(best);
  for (let b = lo; b <= hi; b++) {
    if (b === best) continue;
    const s = score(b);
    if (s > bestScore || (s === bestScore && b !== current && best !== current && Math.abs(b - current) < Math.abs(best - current))) {
      best = b;
      bestScore = s;
    }
  }
  if (best === current) return false;
  rects[low ? lowIndex : highIndex] = best;
  return true;
}

/** Free cells: each mixed cell of the `xs`/`ys` lattice moves its own edges. Returns the rectangles and the passes run. */
function refineCells(source: PixelBuffer, lattice: LatticeData, periods: [number, number], options: MultipassOptions, metric: ColorMetric): { rects: Int32Array; passes: number } {
  const { xs, ys, votes } = lattice;
  const criterion = criterionOf(lattice.labels, metric);
  const ranges = periods.map(p => widthRange(p));
  const reaches = periods.map(p => Math.max(1, Math.floor(p / 2)));
  const cols = xs.length - 1;
  const rows = ys.length - 1;
  const rects = new Int32Array(cols * rows * 4);
  const mixed = new Uint8Array(cols * rows);
  const basesOf = (gx: number, gy: number): number[] => [xs[gx], ys[gy], xs[gx + 1], ys[gy + 1]];
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const o = (gy * cols + gx) * 4;
      rects.set(basesOf(gx, gy), o);
      mixed[gy * cols + gx] = isMixed(criterion, xs[gx], ys[gy], xs[gx + 1], ys[gy + 1], options.tolerance) ? 1 : 0;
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
      for (const side of sides) {
        const axis = side === 0 || side === 2 ? 0 : 1;
        const length = axis === 0 ? source.width : source.height;
        moved = moveCellEdge(votes[axis], source.width, length, rects, o, side, bases[side], ranges[axis].wLo, reaches[axis]) || moved;
      }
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

/**
 * Columns and rows `preserve-ratio` aims at: the columns / rows ratio of the source area the grid covers, within
 * rounding. Only adds: when the refined grid has too few columns for its rows, columns are added, and the other way
 * round; nothing is added when adding one line would not bring the ratio closer.
 */
export function ratioTarget(cols: number, rows: number, spanX: number, spanY: number): { cols: number; rows: number } {
  if (cols <= 0 || rows <= 0 || spanX <= 0 || spanY <= 0) return { cols, rows };
  const wantCols = Math.min(spanX, Math.round((rows * spanX) / spanY));
  if (wantCols > cols) return { cols: wantCols, rows };
  const wantRows = Math.min(spanY, Math.round((cols * spanY) / spanX));
  if (wantRows > rows) return { cols, rows: wantRows };
  return { cols, rows };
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
  const uniformXs = uniformBounds(uniformWidth, grid.offsetX, grid.pixelSize, source.width);
  const uniformYs = uniformBounds(uniformHeight, grid.offsetY, grid.pixelSize, source.height);
  const lines = refineLines(source, uniformXs, uniformYs, grid.pixelSize, options.maxPasses, metric, alphaThreshold);
  const { xs, ys } = lines;
  let passes = lines.passes;
  const cols = xs.length - 1;
  const rows = ys.length - 1;
  const lattice = latticeData(source, xs, ys, lines.periods, lines.last, metric, alphaThreshold);
  let rects: Int32Array;
  if (options.adapt === 'cells') {
    const cells = refineCells(source, lattice, lines.periods, options, metric);
    rects = cells.rects;
    passes += cells.passes;
  } else {
    rects = new Int32Array(cols * rows * 4);
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) rects.set([xs[gx], ys[gy], xs[gx + 1], ys[gy + 1]], (gy * cols + gx) * 4);
    }
  }

  // Extra pixels: back to the ratio of the source area the grid covers, duplicating where the cells are widest.
  let target = { cols, rows };
  if (options.extra === 'preserve-ratio' && cols > 0 && rows > 0) target = ratioTarget(cols, rows, xs[cols] - xs[0], ys[rows] - ys[0]);
  const xOut = expandLines(xs, planDuplicates(xs, target.cols));
  const yOut = expandLines(ys, planDuplicates(ys, target.rows));
  const width = xOut.map.length;
  const height = yOut.map.length;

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

  const geometry: GridGeometry = {
    kind: options.adapt,
    xs: xOut.bounds,
    ys: yOut.bounds,
    cells: cellRects,
    insertedColumns: xOut.inserted,
    insertedRows: yOut.inserted,
    passes,
    uncleanCells: 0,
  };
  // Counted on the final geometry, exactly as `countUncleanCells` recounts it (the labels of its lattice are reused
  // when the duplicates of `preserve-ratio` did not change it).
  const finalLabels = sameLines(geometry.xs, xs) && sameLines(geometry.ys, ys) ? lattice.labels : labelPixels(source, geometry.xs, geometry.ys, metric, alphaThreshold);
  geometry.uncleanCells = countMixed(criterionOf(finalLabels, metric), geometry, options.tolerance);
  return {
    geometry,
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
 * Mixed cells of a geometry (see the module comment): the cells (`xs`/`ys` lattice, or the `cells` rectangles when
 * present) with less than `tolerance` of their pixels in their main colour. Labels as in `refineGrid`, with the main
 * colours taken from the cells of the `xs`/`ys` lattice. `refineGrid` reports exactly this for its final geometry.
 */
export function countUncleanCells(
  source: PixelBuffer,
  geometry: Pick<GridGeometry, 'xs' | 'ys' | 'cells'>,
  tolerance: number,
  metric: ColorMetric,
  alphaThreshold: number,
): number {
  return countMixed(criterionOf(labelPixels(source, geometry.xs, geometry.ys, metric, alphaThreshold), metric), geometry, tolerance);
}

/** Mixed cells of a geometry under a criterion (see `countUncleanCells`). */
function countMixed(criterion: Criterion, geometry: Pick<GridGeometry, 'xs' | 'ys' | 'cells'>, tolerance: number): number {
  const { xs, ys, cells } = geometry;
  const cols = xs.length - 1;
  const rows = ys.length - 1;
  let unclean = 0;
  if (cells) {
    for (let o = 0; o + 3 < cells.length; o += 4) if (isMixed(criterion, cells[o], cells[o + 1], cells[o + 2], cells[o + 3], tolerance)) unclean++;
  } else {
    for (let gy = 0; gy < rows; gy++) for (let gx = 0; gx < cols; gx++) if (isMixed(criterion, xs[gx], ys[gy], xs[gx + 1], ys[gy + 1], tolerance)) unclean++;
  }
  return unclean;
}
