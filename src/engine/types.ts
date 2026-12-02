/**
 * Public types of the PixelClean engine.
 *
 * Everything here is plain data (no DOM types, no Map/Set, no class instances)
 * so that options and results can be sent through `postMessage`, stored as JSON
 * and used from Node, a Web Worker or the main thread alike.
 */

/** RGBA, 8 bits per channel, row-major, not premultiplied. `data.length === width * height * 4`. */
export interface PixelBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type Rgb = [number, number, number];

export type SamplingMode = 'mode' | 'center' | 'median' | 'average';

export const SAMPLING_MODES: readonly SamplingMode[] = ['mode', 'center', 'median', 'average'];

/** Manual colour edit of one palette entry. `index` refers to the frequency-sorted output palette. */
export interface PaletteOverride {
  index: number;
  rgb: Rgb;
}

/** Fully-resolved, JSON-serialisable engine options. Produce one with `normalizeOptions()`. */
export interface EngineOptions {
  version: 1;
  /** Source pixels per logical pixel (>= 1, may be fractional). */
  pixelSize: number;
  /** Grid phase in source pixels (>= 0). */
  offsetX: number;
  offsetY: number;
  samplingMode: SamplingMode;
  /** Palette size budget (integer, 1..256). */
  maxColors: number;
  /** Alpha (0..255) at or above which a source pixel counts as opaque. */
  alphaThreshold: number;
  despeckle: boolean;
  /** At most one entry per index, sorted by index. */
  paletteOverrides: PaletteOverride[];
}

/** What callers may pass in: everything optional, untrusted values tolerated. */
export type EngineOptionsInput = Partial<Omit<EngineOptions, 'version'>> & { version?: number };

export interface GridParams {
  pixelSize: number;
  offsetX: number;
  offsetY: number;
}

/** Result of `autoDetectGrid`: a `GridParams` (usable as is in the options) plus per-axis periods and a confidence. */
export interface GridDetection extends GridParams {
  /** Common period when X and Y agree (`pixelSizeX === pixelSizeY`), else their geometric mean. */
  pixelSize: number;
  /** Grid phase in source pixels, in `[0, pixelSizeX)` / `[0, pixelSizeY)`; integers when the period is. */
  offsetX: number;
  offsetY: number;
  /** Source pixels per logical pixel horizontally / vertically (may be fractional, e.g. 7.5). */
  pixelSizeX: number;
  pixelSizeY: number;
  /** 0..1: how well the grid explains the edges of the image. Below ~0.5, probably not upscaled pixel art. */
  confidence: number;
}

/** Search range of `autoDetectGrid` (plain JSON). */
export interface GridDetectOptions {
  /** Smallest period considered (default and minimum 2). */
  minPixelSize?: number;
  /** Largest period considered (default 64, and at most a third of the image size). */
  maxPixelSize?: number;
}

export interface PaletteEntry {
  index: number;
  rgb: Rgb;
  hex: string;
  count: number;
}

export interface ProcessResult {
  gridWidth: number;
  gridHeight: number;
  /** One entry per logical pixel, row-major: -1 for transparent, otherwise a palette index. */
  indices: Int16Array;
  /** RGBA image at grid resolution (1 px per logical pixel). */
  image: PixelBuffer;
  palette: PaletteEntry[];
}
