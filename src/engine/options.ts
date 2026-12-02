import { SAMPLING_MODES, type EngineOptions, type EngineOptionsInput, type PaletteOverride, type Rgb, type SamplingMode } from './types';

export const OPTIONS_VERSION = 1;

export const DEFAULT_OPTIONS: Readonly<EngineOptions> = Object.freeze({
  version: OPTIONS_VERSION,
  pixelSize: 1,
  offsetX: 0,
  offsetY: 0,
  samplingMode: 'mode',
  maxColors: 16,
  alphaThreshold: 128,
  despeckle: false,
  paletteOverrides: [],
});

export const LIMITS = Object.freeze({
  pixelSize: { min: 1, max: 4096 },
  offset: { min: 0, max: 65536 },
  maxColors: { min: 1, max: 256 },
  alphaThreshold: { min: 0, max: 255 },
});

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  return Math.round(clampNumber(value, min, max, fallback));
}

function normalizeOverrides(value: unknown): PaletteOverride[] {
  if (!Array.isArray(value)) return [];
  // Last entry wins for a given index (same as repeated `Map.set`).
  const byIndex = new Map<number, Rgb>();
  for (const item of value as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const { index, rgb } = item as { index?: unknown; rgb?: unknown };
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) continue;
    if (!Array.isArray(rgb) || rgb.length < 3) continue;
    const channels = [0, 1, 2].map(i => clampInt(rgb[i], 0, 255, 0));
    byIndex.set(index, [channels[0], channels[1], channels[2]]);
  }
  return Array.from(byIndex, ([index, rgb]) => ({ index, rgb })).sort((a, b) => a.index - b.index);
}

/**
 * Fill defaults and clamp every value to its supported range. Never throws:
 * unknown, mistyped or non-finite values fall back to the default. The result
 * is a fresh object that survives `JSON.parse(JSON.stringify(x))` unchanged,
 * and `normalizeOptions(normalizeOptions(x))` deep-equals `normalizeOptions(x)`.
 */
export function normalizeOptions(input: EngineOptionsInput | null | undefined = {}): EngineOptions {
  const src: EngineOptionsInput = input && typeof input === 'object' ? input : {};
  const d = DEFAULT_OPTIONS;
  const samplingMode: SamplingMode = SAMPLING_MODES.includes(src.samplingMode as SamplingMode) ? (src.samplingMode as SamplingMode) : d.samplingMode;

  return {
    version: OPTIONS_VERSION,
    pixelSize: clampNumber(src.pixelSize, LIMITS.pixelSize.min, LIMITS.pixelSize.max, d.pixelSize),
    offsetX: clampNumber(src.offsetX, LIMITS.offset.min, LIMITS.offset.max, d.offsetX),
    offsetY: clampNumber(src.offsetY, LIMITS.offset.min, LIMITS.offset.max, d.offsetY),
    samplingMode,
    maxColors: clampInt(src.maxColors, LIMITS.maxColors.min, LIMITS.maxColors.max, d.maxColors),
    alphaThreshold: clampInt(src.alphaThreshold, LIMITS.alphaThreshold.min, LIMITS.alphaThreshold.max, d.alphaThreshold),
    despeckle: typeof src.despeckle === 'boolean' ? src.despeckle : d.despeckle,
    paletteOverrides: normalizeOverrides(src.paletteOverrides),
  };
}
