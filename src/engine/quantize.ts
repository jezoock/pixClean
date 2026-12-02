import { DEFAULT_METRIC, nearestIndex, type ColorMetric, type ColorSpace } from './color-metric';
import type { Rgb } from './types';

export interface WeightedColor {
  r: number;
  g: number;
  b: number;
  weight: number;
}

/** Unique opaque (alpha > 0) colours with their pixel count, by descending count (ties: first occurrence). */
export function collectColors(pixels: Uint8ClampedArray): WeightedColor[] {
  const colorMap = new Map<number, WeightedColor>();
  for (let idx = 0; idx < pixels.length; idx += 4) {
    if (pixels[idx + 3] === 0) continue;
    const key = (pixels[idx] << 16) | (pixels[idx + 1] << 8) | pixels[idx + 2];
    const existing = colorMap.get(key);
    if (existing) {
      existing.weight++;
    } else {
      colorMap.set(key, { r: pixels[idx], g: pixels[idx + 1], b: pixels[idx + 2], weight: 1 });
    }
  }
  return Array.from(colorMap.values()).sort((a, b) => b.weight - a.weight);
}

export interface KMeansOptions {
  /** Centroids that take part in the assignment but never move (locked, added or host colours). */
  fixed?: readonly Rgb[];
  /** Starting positions of the first free centroids (at most `k` are used); the rest are picked by K-Means++. */
  seeds?: readonly Rgb[];
  metric?: ColorMetric;
}

const MAX_ITERATIONS = 18;

/**
 * Deterministic weighted K-Means with K-Means++ (farthest-first) seeding.
 * Returns `[...fixed, ...free]`, with at most `k` free centroids (fewer if the colours run out).
 * With no fixed centroid and no seed, the first centroid is the most frequent colour.
 */
export function kMeans(colors: readonly WeightedColor[], k: number, options: KMeansOptions = {}): Rgb[] {
  const metric = options.metric ?? DEFAULT_METRIC;
  const fixed = (options.fixed ?? []).map((c): Rgb => [c[0], c[1], c[2]]);
  const free: Rgb[] = (options.seeds ?? []).slice(0, Math.max(0, k)).map((c): Rgb => [c[0], c[1], c[2]]);
  if (colors.length === 0 || k <= 0) return fixed.concat(free);

  if (fixed.length + free.length === 0) free.push([colors[0].r, colors[0].g, colors[0].b]);

  // Farthest-first seeding, weighted by sqrt(count), from every centroid placed so far.
  const minDists = new Float64Array(colors.length).fill(Infinity);
  const updateMinDists = (c: Rgb) => {
    for (let i = 0; i < colors.length; i++) {
      const d = metric.distSq(colors[i].r, colors[i].g, colors[i].b, c[0], c[1], c[2]);
      if (d < minDists[i]) minDists[i] = d;
    }
  };
  fixed.forEach(updateMinDists);
  free.forEach(updateMinDists);

  while (free.length < k) {
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < colors.length; i++) {
      const score = minDists[i] * Math.sqrt(colors[i].weight);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break; // every colour already sits on a centroid
    const next: Rgb = [colors[bestIdx].r, colors[bestIdx].g, colors[bestIdx].b];
    free.push(next);
    updateMinDists(next);
  }

  const all = fixed.concat(free);
  const nFixed = fixed.length;
  const cluster = new Int16Array(colors.length).fill(-1);
  const space = metric.space;
  if (space) return kMeansInSpace(colors, all, nFixed, cluster, space);

  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    let changed = false;
    const sumR = new Float64Array(all.length);
    const sumG = new Float64Array(all.length);
    const sumB = new Float64Array(all.length);
    const sumW = new Float64Array(all.length);

    for (let i = 0; i < colors.length; i++) {
      const c = colors[i];
      const best = nearestIndex(metric, c.r, c.g, c.b, all);
      if (cluster[i] !== best) {
        cluster[i] = best;
        changed = true;
      }
      sumR[best] += c.r * c.weight;
      sumG[best] += c.g * c.weight;
      sumB[best] += c.b * c.weight;
      sumW[best] += c.weight;
    }

    for (let j = nFixed; j < all.length; j++) {
      if (sumW[j] > 0) all[j] = [Math.round(sumR[j] / sumW[j]), Math.round(sumG[j] / sumW[j]), Math.round(sumB[j] / sumW[j])];
    }

    if (!changed) break;
  }

  return all;
}

/**
 * Lloyd iterations for a metric with a Euclidean working space: distances and centroid averages are
 * computed in that space (e.g. OKLab); centroids are converted back to sRGB (rounded, clamped) each iteration.
 */
function kMeansInSpace(colors: readonly WeightedColor[], all: Rgb[], nFixed: number, cluster: Int16Array, space: ColorSpace): Rgb[] {
  const n = colors.length;
  const k = all.length;
  const pts = new Float64Array(n * 3);
  const tmp = new Float64Array(3);
  for (let i = 0; i < n; i++) {
    space.toSpace(colors[i].r, colors[i].g, colors[i].b, tmp);
    pts.set(tmp, i * 3);
  }
  const cen = new Float64Array(k * 3);
  const setCentroid = (j: number) => {
    space.toSpace(all[j][0], all[j][1], all[j][2], tmp);
    cen.set(tmp, j * 3);
  };
  for (let j = 0; j < k; j++) setCentroid(j);

  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    let changed = false;
    const sum = new Float64Array(k * 3);
    const sumW = new Float64Array(k);
    for (let i = 0; i < n; i++) {
      const x = pts[i * 3];
      const y = pts[i * 3 + 1];
      const z = pts[i * 3 + 2];
      let best = 0;
      let bestD = Infinity;
      for (let j = 0; j < k; j++) {
        const dx = x - cen[j * 3];
        const dy = y - cen[j * 3 + 1];
        const dz = z - cen[j * 3 + 2];
        const d = dx * dx + dy * dy + dz * dz;
        if (d < bestD) {
          bestD = d;
          best = j;
        }
      }
      if (cluster[i] !== best) {
        cluster[i] = best;
        changed = true;
      }
      const w = colors[i].weight;
      sum[best * 3] += x * w;
      sum[best * 3 + 1] += y * w;
      sum[best * 3 + 2] += z * w;
      sumW[best] += w;
    }
    for (let j = nFixed; j < k; j++) {
      if (sumW[j] > 0) {
        all[j] = space.fromSpace(sum[j * 3] / sumW[j], sum[j * 3 + 1] / sumW[j], sum[j * 3 + 2] / sumW[j]);
        setCentroid(j);
      }
    }
    if (!changed) break;
  }
  return all;
}

/** Nearest centroid of every pixel; -1 for transparent (alpha 0) pixels or when there is no centroid. */
export function assignPixels(pixels: Uint8ClampedArray, centroids: readonly Rgb[], metric: ColorMetric = DEFAULT_METRIC): Int16Array {
  const assignments = new Int16Array(pixels.length / 4).fill(-1);
  if (centroids.length === 0) return assignments;
  const cache = new Map<number, number>();
  for (let i = 0; i < assignments.length; i++) {
    const idx = i * 4;
    if (pixels[idx + 3] === 0) continue;
    const key = (pixels[idx] << 16) | (pixels[idx + 1] << 8) | pixels[idx + 2];
    let best = cache.get(key);
    if (best === undefined) {
      best = nearestIndex(metric, pixels[idx], pixels[idx + 1], pixels[idx + 2], centroids);
      cache.set(key, best);
    }
    assignments[i] = best;
  }
  return assignments;
}

/**
 * Deterministic K-Means++ quantisation (zero dithering): `k` free centroids plus the optional fixed ones.
 * `centroids` is `[...fixed, ...free]` and `assignments` indexes it (-1 for transparent pixels).
 */
export function quantizeKMeans(pixels: Uint8ClampedArray, k: number, options: KMeansOptions = {}): { centroids: Rgb[]; assignments: Int16Array } {
  const metric = options.metric ?? DEFAULT_METRIC;
  const centroids = kMeans(collectColors(pixels), k, options);
  return { centroids, assignments: assignPixels(pixels, centroids, metric) };
}
