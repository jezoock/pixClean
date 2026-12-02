import type { GridDetectOptions, GridDetection, PixelBuffer } from './types';

/**
 * Grid detection, axis by axis.
 *
 * 1. Edge profile: for every column boundary (and every row boundary) sum, over the whole image, the
 *    colour step between the two neighbouring pixels (premultiplied RGBA, so the colour hidden in
 *    transparent pixels does not matter). Small steps (smooth gradients, mild noise) are ignored, big
 *    ones capped. On pixel art the profile is a comb: tall at the grid lines, low inside the cells.
 * 2. Score of a candidate period T (fractional, from 2 to `maxPixelSize`): fold the mean-removed profile
 *    modulo T and take, at the best phase, the edge energy in a 1 px band, i.e. the share of the edges
 *    lying on the grid lines minus the share randomly placed edges would give. Multiples of the true
 *    period capture only part of the edges (~1/m); divisors pay a larger random share; sparse alignments
 *    of a few strong edges capture little of the total.
 * 3. Harmonic suppression. The remaining ambiguity is with divisors (for a large period, T and T/2 score
 *    alike) and, on small images, multiples. Starting from the best score:
 *    - up: a near-tie multiple m * T is taken when, folded at m * T, the extra lines of T are empty
 *      (or so weak that m * T captures as much as T);
 *    - down: then the smallest divisor T / m whose m sub-grids all carry edges (at least HARMONIC_RATIO
 *      of the main line's energy) and which captures at least as much as T is taken.
 *    This prefers the smallest period whose lines are all real, never a period with empty lines.
 * 4. Refinement: the edge centroid of every grid line is fitted by weighted least squares
 *    (position = offset + j * period), giving a sub-pixel period and offset. A period whose difference
 *    with the nearest integer drifts by less than half a pixel over the axis is snapped to it.
 * 5. Confidence: share of the edge energy above the noise floor (median energy away from the lines)
 *    lying on the grid lines, rescaled so that random edges give 0 and edges only on the lines give 1.
 *
 * X and Y are then merged into one square grid when their periods agree, when one axis carries no
 * reliable signal (its offset is then measured at the other axis' period), when one period is a
 * multiple of the other and the coarse axis also has edges on the finer lines, or when a common period
 * explains both axes about as well; otherwise the two periods are returned independently.
 */

/** Colour steps (Euclidean distance, premultiplied RGBA, 0..510) up to this size are ignored. */
const EDGE_DEAD_ZONE = 6;
/**
 * Colour steps are capped at this size, so that a line counts by how many edges it holds more than by
 * their contrast: otherwise the outline of a sprite on transparency (steps of 255+) outweighs the art.
 */
const EDGE_SATURATION = 160;
/** Fold resolution: bins per source pixel. */
const BINS_PER_PIXEL = 4;
/** Width (source pixels) of the band around a grid line whose edge energy is counted. */
const LINE_BAND = 1;
/** Local maxima scoring at least this share of the best score are treated as possible harmonics of it. */
const NEAR_TIE = 0.7;
/** A sub-grid "carries edges" when its energy reaches this share of the main grid line's. */
const HARMONIC_RATIO = 0.4;
/** A sub-grid holding less than this share of the main line's energy is "empty" (see `selectPeriod`). */
const EMPTY_SUBGRID = 0.1;
/** Same test across axes: the coarse axis' extra lines need only this share to adopt the finer period. */
const CROSS_AXIS_RATIO = 0.25;
/** Two axis periods closer than this (relative) are the same period. */
const SAME_PERIOD_TOLERANCE = 0.02;
/** Below this per-axis confidence, an axis is considered to carry no grid signal. */
const WEAK_AXIS = 0.35;
const DEFAULT_MAX_PIXEL_SIZE = 64;

interface Axis {
  /** `profile[i]`: edge energy of the boundary between pixel i and i + 1, i.e. at position i + 1. */
  profile: Float64Array;
  /** The profile minus its mean. */
  centred: Float64Array;
  /** Sum of the profile. */
  energy: number;
}

interface AxisGrid {
  period: number;
  offset: number;
  confidence: number;
}

interface Fold {
  /** Centred edge energy of the band starting at each bin (circular, LINE_BAND wide). */
  bands: Float64Array;
  /** Index of the best band. */
  peak: number;
  /** Phase (source pixels, in [0, period)) of the energy centroid of the best band. */
  phase: number;
}

const NEUTRAL: Readonly<GridDetection> = Object.freeze({ pixelSize: 1, offsetX: 0, offsetY: 0, pixelSizeX: 1, pixelSizeY: 1, confidence: 0 });

/**
 * Estimate the pixel-art grid of `source`: source pixels per logical pixel (`pixelSize`; per axis in
 * `pixelSizeX` / `pixelSizeY`; possibly fractional), the phase of the grid (`offsetX`, `offsetY`, in
 * `[0, period)`), and a `confidence` in [0, 1]. Below ~0.5 the image is probably not upscaled pixel art
 * and callers should keep `pixelSize: 1`. Images without any edge return `pixelSize: 1, confidence: 0`.
 * Pure and deterministic.
 */
export function autoDetectGrid(source: PixelBuffer, options: GridDetectOptions = {}): GridDetection {
  const { width, height } = source;
  const minSize = Math.max(2, finiteOr(options.minPixelSize, 2));
  const maxSize = Math.min(finiteOr(options.maxPixelSize, DEFAULT_MAX_PIXEL_SIZE), Math.floor(Math.max(width, height) / 3));
  if (width < 4 || height < 4 || !(maxSize >= minSize)) return { ...NEUTRAL };

  const [axisX, axisY] = edgeProfiles(source).map(toAxis);
  const limitX = Math.min(maxSize, Math.floor(width / 3));
  const limitY = Math.min(maxSize, Math.floor(height / 3));
  const hasX = axisX.energy > 0 && limitX >= minSize;
  const hasY = axisY.energy > 0 && limitY >= minSize;
  if (!hasX && !hasY) return { ...NEUTRAL };

  const length = Math.max(width, height);
  const candidates = candidatePeriods(minSize, maxSize, length);
  const bandsX = hasX ? candidates.map(t => (t > limitX ? -Infinity : bestBand(axisX, t))) : null;
  const bandsY = hasY ? candidates.map(t => (t > limitY ? -Infinity : bestBand(axisY, t))) : null;

  const gridX = bandsX ? fitAxis(axisX, selectPeriod([axisX], candidates, bandsX, length)) : null;
  const gridY = bandsY ? fitAxis(axisY, selectPeriod([axisY], candidates, bandsY, length)) : null;

  /** Square grid at (about) `period`: both axes refined, their periods averaged, then offsets refitted. */
  const square = (period: number): { grid: GridDetection; weakest: number } => {
    const x = gridX ? fitAxis(axisX, period) : null;
    const y = gridY ? fitAxis(axisY, period) : null;
    const wx = x ? x.confidence + 1e-6 : 0;
    const wy = y ? y.confidence + 1e-6 : 0;
    const common = snapPeriod(((x?.period ?? 0) * wx + (y?.period ?? 0) * wy) / (wx + wy), length);
    const fx = x ? fitAxis(axisX, common, true) : null;
    const fy = y ? fitAxis(axisY, common, true) : null;
    const confidence = fx && fy ? (fx.confidence * axisX.energy + fy.confidence * axisY.energy) / (axisX.energy + axisY.energy) : (fx ?? fy)!.confidence;
    return { grid: result(common, common, fx?.offset ?? 0, fy?.offset ?? 0, confidence), weakest: Math.min(fx?.confidence ?? 1, fy?.confidence ?? 1) };
  };

  if (!gridX || !gridY) return square((gridX ?? gridY)!.period).grid;

  const xWeak = gridX.confidence < WEAK_AXIS;
  const yWeak = gridY.confidence < WEAK_AXIS;
  if (xWeak !== yWeak) return square(xWeak ? gridY.period : gridX.period).grid;
  if (Math.abs(gridX.period - gridY.period) <= SAME_PERIOD_TOLERANCE * Math.min(gridX.period, gridY.period)) return square((gridX.period + gridY.period) / 2).grid;

  // Different periods in an integer ratio: art drawn with 2-cell runs along one axis makes that axis
  // look twice as coarse. Square grid at the finer period if the coarse axis has edges on the finer
  // grid's extra lines too (weaker evidence than a divisor needs on its own axis), else independent.
  const independent = Math.min(gridX.confidence, gridY.confidence);
  const [fine, coarse, coarseAxis] = gridX.period < gridY.period ? [gridX.period, gridY.period, axisY] : [gridY.period, gridX.period, axisX];
  const ratio = Math.round(coarse / fine);
  if (ratio >= 2 && Math.abs(coarse / fine - ratio) <= SAME_PERIOD_TOLERANCE * ratio) {
    if (subGridsCarryEdges(fold(coarseAxis, coarse), ratio, CROSS_AXIS_RATIO)) return square(fine).grid;
    return result(gridX.period, gridY.period, gridX.offset, gridY.offset, independent);
  }
  // Otherwise keep a square grid if the best joint period explains each axis about as well.
  const joint = candidates.map((_, i) => bandsX![i] + bandsY![i]);
  const common = square(selectPeriod([axisX, axisY], candidates, joint, length));
  if (common.weakest >= independent - 0.05) return common.grid;
  return result(gridX.period, gridY.period, gridX.offset, gridY.offset, independent);
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function round(value: number, scale: number): number {
  return Math.round(value * scale) / scale;
}

function result(px: number, py: number, ox: number, oy: number, confidence: number): GridDetection {
  const pixelSizeX = round(px, 1000);
  const pixelSizeY = round(py, 1000);
  return {
    pixelSize: pixelSizeX === pixelSizeY ? pixelSizeX : round(Math.sqrt(pixelSizeX * pixelSizeY), 1000),
    offsetX: normaliseOffset(ox, pixelSizeX),
    offsetY: normaliseOffset(oy, pixelSizeY),
    pixelSizeX,
    pixelSizeY,
    confidence: round(Math.min(1, Math.max(0, confidence)), 1000),
  };
}

/** Offset in [0, period): an integer for an integer period, else rounded to 1/100 px. */
function normaliseOffset(offset: number, period: number): number {
  let o = offset % period;
  if (o < 0) o += period;
  o = Number.isInteger(period) ? Math.round(o) : round(o, 100);
  return o >= period ? 0 : o;
}

/** Edge energy of every column boundary (X) and row boundary (Y). */
function edgeProfiles(source: PixelBuffer): [Float64Array, Float64Array] {
  const { width, height, data } = source;
  const px = new Float64Array(width - 1);
  const py = new Float64Array(height - 1);
  // Premultiplied RGBA of the current and previous rows.
  let row = new Float64Array(width * 4);
  let prev = new Float64Array(width * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const j = x * 4;
      const a = data[i + 3] / 255;
      row[j] = data[i] * a;
      row[j + 1] = data[i + 1] * a;
      row[j + 2] = data[i + 2] * a;
      row[j + 3] = data[i + 3];
      if (x > 0) px[x - 1] += step(row, j, row, j - 4);
      if (y > 0) py[y - 1] += step(row, j, prev, j);
    }
    [prev, row] = [row, prev];
  }
  return [px, py];
}

function step(a: Float64Array, i: number, b: Float64Array, j: number): number {
  const dr = a[i] - b[j];
  const dg = a[i + 1] - b[j + 1];
  const db = a[i + 2] - b[j + 2];
  const da = a[i + 3] - b[j + 3];
  const d = Math.sqrt(dr * dr + dg * dg + db * db + da * da);
  return d > EDGE_DEAD_ZONE ? Math.min(d - EDGE_DEAD_ZONE, EDGE_SATURATION) : 0;
}

function toAxis(profile: Float64Array): Axis {
  let energy = 0;
  for (let i = 0; i < profile.length; i++) energy += profile[i];
  const mean = profile.length > 0 ? energy / profile.length : 0;
  return { profile, centred: profile.map(v => v - mean), energy };
}

/** Candidate periods; between two of them the grid drifts by at most ~1 px over `length` pixels. */
function candidatePeriods(min: number, max: number, length: number): number[] {
  const out: number[] = [];
  for (let t = min; t <= max + 1e-9; t += Math.max(0.005, t / length)) out.push(t);
  return out;
}

/** Best band energy of the fold at period `t` (the score before normalisation), without allocating. */
function bestBand(axis: Axis, t: number): number {
  const bands = fold(axis, t).bands;
  let best = -Infinity;
  for (let b = 0; b < bands.length; b++) if (bands[b] > best) best = bands[b];
  return best;
}

/** Fold the centred profile modulo `t` (boundary positions are i + 1). */
function fold(axis: Axis, t: number): Fold {
  const { centred } = axis;
  const count = Math.ceil(t * BINS_PER_PIXEL);
  const bins = new Float64Array(count);
  const weighted = new Float64Array(count);
  let phase = 0;
  for (let i = 0; i < centred.length; i++) {
    phase += 1;
    if (phase >= t) phase -= t;
    const bin = Math.min(count - 1, (phase * BINS_PER_PIXEL) | 0);
    bins[bin] += centred[i];
    weighted[bin] += centred[i] * phase;
  }
  const width = Math.round(LINE_BAND * BINS_PER_PIXEL);
  const bands = new Float64Array(count);
  let acc = 0;
  for (let k = 0; k < width; k++) acc += bins[k % count];
  let peak = 0;
  for (let b = 0; b < count; b++) {
    bands[b] = acc;
    if (acc > bands[peak]) peak = b;
    acc += bins[(b + width) % count] - bins[b];
  }
  // Energy centroid of the best band (positive bins only), unwrapped past the end of the period.
  let sw = 0;
  let sp = 0;
  for (let k = 0; k < width; k++) {
    const bin = (peak + k) % count;
    if (bins[bin] <= 0) continue;
    sw += bins[bin];
    sp += weighted[bin] + (peak + k >= count ? t * bins[bin] : 0);
  }
  const centre = sw > 0 ? sp / sw : (peak + width / 2) / BINS_PER_PIXEL;
  return { bands, peak, phase: ((centre % t) + t) % t };
}

/**
 * Pick the period from the per-candidate best band energies (summed over `axes`), with harmonic
 * suppression: up to a near-tie multiple of the best period when the best one is only a divisor of it,
 * then down to the smallest divisor that explains the period. `length`: the axis length the candidate
 * grid was built for.
 */
function selectPeriod(axes: Axis[], candidates: number[], bands: number[], length: number): number {
  let best = 0;
  for (let i = 1; i < bands.length; i++) if (bands[i] > bands[best]) best = i;
  if (!(bands[best] > 0)) return candidates[best];
  const score = (t: number) => axes.reduce((sum, axis) => sum + bestBand(axis, t), 0);
  // The candidate grid lets the grid drift by up to ~1 px over the axis, enough to blur the fold
  // tests below: polish the periods they look at.
  const refine = (t: number) => {
    let top = t;
    let topScore = score(t);
    for (let k = -4; k <= 4; k++) {
      const u = t + (k * t) / (4 * length);
      const su = k === 0 || u < candidates[0] ? -Infinity : score(u);
      if (su > topScore) [top, topScore] = [u, su];
    }
    return top;
  };

  // Up: a near-tie local maximum at m times the best period, whose fold shows that the best period's
  // extra lines are empty, or carry too little to matter (it captures as much as the best period).
  // An uneven but populated sub-grid does not count: on small images it is common.
  let period = refine(candidates[best]);
  const bestScore = score(period);
  for (let i = best + 1; i < bands.length; i++) {
    const isPeak = bands[i] >= bands[i - 1] && (i + 1 >= bands.length || bands[i] >= bands[i + 1]);
    if (!isPeak || bands[i] < NEAR_TIE * bands[best]) continue;
    const ratio = candidates[i] / candidates[best];
    const m = Math.round(ratio);
    if (m < 2 || Math.abs(ratio - m) > SAME_PERIOD_TOLERANCE * m) continue;
    const multiple = refine(candidates[i]);
    const folds = axes.map(axis => fold(axis, multiple));
    const empty = !folds.every(f => subGridsCarryEdges(f, m, EMPTY_SUBGRID));
    const weak = !folds.every(f => subGridsCarryEdges(f, m, HARMONIC_RATIO));
    if (empty || (weak && score(multiple) >= 0.95 * bestScore)) period = multiple;
  }
  return smallestExplainingDivisor(axes, period, candidates[0], score);
}

/**
 * `period / m` for the largest m such that, on every axis, the m sub-grids carry edges, and the
 * divisor captures at least as much edge energy beyond chance as `period` itself; else `period`.
 */
function smallestExplainingDivisor(axes: Axis[], period: number, min: number, score: (t: number) => number): number {
  const folds = axes.map(axis => fold(axis, period));
  const own = score(period);
  for (let m = Math.floor(period / min + 1e-9); m >= 2; m--) {
    if (folds.every(f => subGridsCarryEdges(f, m, HARMONIC_RATIO)) && score(period / m) >= own) return period / m;
  }
  return period;
}

/**
 * Whether, in a fold at some period, each of the m - 1 sub-grid phases `peak + i * period / m` holds at
 * least `ratio` of the peak's energy (both measured above the quietest band: the cell interiors).
 */
function subGridsCarryEdges({ bands, peak }: Fold, m: number, ratio: number): boolean {
  const count = bands.length;
  let floor = Infinity;
  for (let b = 0; b < count; b++) if (bands[b] < floor) floor = bands[b];
  const height = bands[peak] - floor;
  if (height <= 0) return true;
  const reach = Math.round(0.5 * BINS_PER_PIXEL);
  for (let i = 1; i < m; i++) {
    const centre = Math.round(peak + (i * count) / m);
    let sub = -Infinity;
    for (let d = -reach; d <= reach; d++) sub = Math.max(sub, bands[(((centre + d) % count) + count) % count]);
    if (sub - floor < ratio * height) return false;
  }
  return true;
}

/**
 * Refine period and offset by a weighted least-squares fit of the edge centroid of every grid line
 * (with `fixedPeriod`, only the offset), snap the period, and measure the confidence.
 */
function fitAxis(axis: Axis, period: number, fixedPeriod = false): AxisGrid {
  const { profile } = axis;
  const n = profile.length;
  let t = period;
  let offset = fold(axis, t).phase;
  const floor = noiseFloor(profile, t, offset);

  for (let iteration = 0; iteration < 3; iteration++) {
    const half = t / 3;
    let sw = 0;
    let sj = 0;
    let sp = 0;
    let sjj = 0;
    let sjp = 0;
    // Only lines whose whole window is inside the axis: a window clipped by the image border biases the centroid.
    for (let j = Math.ceil((1 + half - offset) / t); offset + j * t + half <= n; j++) {
      const centre = offset + j * t;
      let w = 0;
      let wp = 0;
      for (let b = Math.max(1, Math.ceil(centre - half)); b <= Math.min(n, Math.floor(centre + half)); b++) {
        const e = profile[b - 1] - floor;
        if (e <= 0) continue;
        w += e;
        wp += e * b;
      }
      if (w <= 0) continue;
      const p = wp / w;
      sw += w;
      sj += w * j;
      sp += w * p;
      sjj += w * j * j;
      sjp += w * j * p;
    }
    if (sw <= 0) break;
    const denominator = sw * sjj - sj * sj;
    if (!fixedPeriod && denominator > 1e-9 * sw * sw) {
      const slope = (sw * sjp - sj * sp) / denominator;
      if (slope > t * 0.9 && slope < t * 1.1) t = slope;
    }
    offset = (sp - t * sj) / sw;
  }

  if (!fixedPeriod) {
    const refined = fitAxis(axis, snapPeriod(t, n + 1), true);
    // With jittery fractional edges the fit can lock onto the wrong lines and wander off: a large move
    // is kept only if it explains the edges at least as well as the starting period.
    if (Math.abs(refined.period - period) <= 0.02 * period) return refined;
    const initial = fitAxis(axis, period, true);
    return refined.confidence >= initial.confidence ? refined : initial;
  }
  return { period: t, offset, confidence: gridConfidence(profile, t, offset) };
}

/** Snap to the nearest integer when the difference drifts by less than half a pixel over `length`. */
function snapPeriod(t: number, length: number): number {
  const nearest = Math.round(t);
  return Math.abs(t - nearest) * (length / t) < 0.5 ? nearest : t;
}

/** Distance (source pixels) from boundary position `b` to the nearest grid line. */
function lineDistance(b: number, t: number, offset: number): number {
  const r = (((b - offset) % t) + t) % t;
  return Math.min(r, t - r);
}

/** Half-width of the band counted as "on the line" by the confidence: 1 px, 1/2 px for small periods. */
function confidenceBand(t: number): number {
  return t >= 6 ? 1 : 0.5;
}

/** Median edge energy away from the grid lines: what the profile looks like without edges. */
function noiseFloor(profile: Float64Array, t: number, offset: number): number {
  const band = confidenceBand(t);
  const off: number[] = [];
  for (let i = 0; i < profile.length; i++) if (lineDistance(i + 1, t, offset) > band) off.push(profile[i]);
  if (off.length === 0) return 0;
  off.sort((a, b) => a - b);
  return off[off.length >> 1];
}

/**
 * Share of the edge energy above the noise floor lying on the grid lines, rescaled so that the share
 * expected from randomly placed edges maps to 0 and edges only on the lines map to 1.
 */
function gridConfidence(profile: Float64Array, t: number, offset: number): number {
  const band = confidenceBand(t);
  const floor = noiseFloor(profile, t, offset);
  let on = 0;
  let total = 0;
  let onCount = 0;
  for (let i = 0; i < profile.length; i++) {
    const e = Math.max(0, profile[i] - floor);
    total += e;
    if (lineDistance(i + 1, t, offset) <= band) {
      on += e;
      onCount++;
    }
  }
  const expected = onCount / profile.length;
  if (total <= 0 || expected >= 1) return 0;
  return Math.max(0, (on / total - expected) / (1 - expected));
}
