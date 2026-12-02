import { redmeanDistSq } from './color';
import type { ColorMetricName, Rgb } from './types';

/**
 * Colour distance used by quantisation, nearest-colour mapping and palette matching.
 * Everything that compares colours goes through a `ColorMetric`, so the metric can be swapped
 * (e.g. OKLab) in one place. Only squared distances are compared, never summed across metrics.
 */
export interface ColorMetric {
  readonly name: string;
  distSq(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number;
  /**
   * Largest squared distance at which two colours still count as "the same palette entry" across
   * recomputes (edit anchors, previous palette). Expressed in this metric's units.
   */
  readonly matchThresholdSq: number;
  /**
   * Optional Euclidean working space of the metric. When present, `distSq` equals the squared Euclidean
   * distance between the `toSpace` coordinates, and K-means averages centroids in this space (then
   * converts back with `fromSpace`) instead of averaging sRGB channels.
   */
  readonly space?: ColorSpace;
}

export interface ColorSpace {
  /** Writes the 3 coordinates of an sRGB colour (integer 0..255 channels) into `out`. */
  toSpace(r: number, g: number, b: number, out: Float64Array): void;
  /** Converts coordinates back to sRGB: rounded and clamped to 0..255. */
  fromSpace(x: number, y: number, z: number): Rgb;
}

/** Redmean: about 3 units per level of uniform grey shift, so 96 is ~32 levels on every channel. */
export const REDMEAN_METRIC: ColorMetric = Object.freeze({
  name: 'redmean',
  distSq: redmeanDistSq,
  matchThresholdSq: 96 * 96,
});

export const DEFAULT_METRIC: ColorMetric = REDMEAN_METRIC;

/** sRGB (0..255) -> linear light (0..1), one entry per 8-bit level. */
const SRGB_TO_LINEAR = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb8(v: number): number {
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return Math.min(255, Math.max(0, Math.round(c * 255)));
}

/** sRGB (integer 0..255 channels) -> OKLab [L, a, b] (Ottosson, 2020). */
export function rgbToOklab(r: number, g: number, b: number, out: Float64Array = new Float64Array(3)): Float64Array {
  const lr = SRGB_TO_LINEAR[r];
  const lg = SRGB_TO_LINEAR[g];
  const lb = SRGB_TO_LINEAR[b];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return out;
}

/** OKLab -> sRGB, rounded and clamped to 0..255 (out-of-gamut colours are clipped per channel). */
export function oklabToRgb(L: number, a: number, b: number): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    linearToSrgb8(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    linearToSrgb8(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    linearToSrgb8(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

const CACHE_BITS = 12;
/**
 * Builds the OKLab metric. The RGB -> OKLab conversion is memoised in a small direct-mapped cache (a pure
 * function of the key, so results never depend on cache state).
 */
function createOklabMetric(): ColorMetric {
  const keys = new Int32Array(1 << CACHE_BITS).fill(-1);
  const labs = new Float64Array(3 << CACHE_BITS);
  const tmp = new Float64Array(3);

  const slotOf = (r: number, g: number, b: number): number => {
    const key = (r << 16) | (g << 8) | b;
    const slot = Math.imul(key, 0x9e3779b1) >>> (32 - CACHE_BITS);
    if (keys[slot] !== key) {
      rgbToOklab(r, g, b, tmp);
      keys[slot] = key;
      const o = slot * 3;
      labs[o] = tmp[0];
      labs[o + 1] = tmp[1];
      labs[o + 2] = tmp[2];
    }
    return slot * 3;
  };

  return Object.freeze({
    name: 'oklab',
    distSq(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
      const o1 = slotOf(r1, g1, b1);
      const x1 = labs[o1];
      const y1 = labs[o1 + 1];
      const z1 = labs[o1 + 2];
      const o2 = slotOf(r2, g2, b2); // may evict the first slot: its values are already read
      const dx = x1 - labs[o2];
      const dy = y1 - labs[o2 + 1];
      const dz = z1 - labs[o2 + 2];
      return dx * dx + dy * dy + dz * dz;
    },
    // About the OKLab distance of a 32-level shift on every channel at mid grey.
    matchThresholdSq: 0.1 * 0.1,
    space: Object.freeze({
      toSpace: (r: number, g: number, b: number, out: Float64Array) => {
        rgbToOklab(r, g, b, out);
      },
      fromSpace: oklabToRgb,
    }),
  });
}

export const OKLAB_METRIC: ColorMetric = createOklabMetric();

export function getMetric(name: ColorMetricName): ColorMetric {
  return name === 'oklab' ? OKLAB_METRIC : REDMEAN_METRIC;
}

export function rgbDistSq(metric: ColorMetric, a: Rgb, b: Rgb): number {
  return metric.distSq(a[0], a[1], a[2], b[0], b[1], b[2]);
}

/**
 * Index of the centroid nearest to (r, g, b), lowest index on ties; -1 if none is allowed.
 * `allowed(i)` restricts the candidates.
 */
export function nearestIndex(metric: ColorMetric, r: number, g: number, b: number, centroids: readonly Rgb[], allowed?: (i: number) => boolean): number {
  let best = -1;
  let bestD = Infinity;
  for (let j = 0; j < centroids.length; j++) {
    if (allowed && !allowed(j)) continue;
    const c = centroids[j];
    const d = metric.distSq(r, g, b, c[0], c[1], c[2]);
    if (d < bestD) {
      bestD = d;
      best = j;
    }
  }
  return best;
}
