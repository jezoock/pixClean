import {
  COLOR_METRIC_NAMES,
  PALETTE_SOURCES,
  SAMPLING_MODES,
  type ColorMetricName,
  type EngineOptions,
  type EngineOptionsInput,
  type HostColor,
  type PaletteEdit,
  type PaletteOptions,
  type PaletteOverride,
  type PaletteSource,
  type Rgb,
  type SamplingMode,
} from './types';

export const OPTIONS_VERSION = 2;

export const DEFAULT_PALETTE_OPTIONS: Readonly<PaletteOptions> = Object.freeze({
  source: 'auto',
  hostColors: Object.freeze([]) as unknown as HostColor[],
  limitHostColors: false,
  edits: Object.freeze([]) as unknown as PaletteEdit[],
  legacyOverrides: Object.freeze([]) as unknown as PaletteOverride[],
});

export const DEFAULT_OPTIONS: Readonly<EngineOptions> = Object.freeze({
  version: OPTIONS_VERSION,
  pixelSize: 1,
  offsetX: 0,
  offsetY: 0,
  samplingMode: 'mode',
  maxColors: 16,
  alphaThreshold: 128,
  despeckle: false,
  metric: 'redmean',
  palette: DEFAULT_PALETTE_OPTIONS as PaletteOptions,
});

export const LIMITS = Object.freeze({
  pixelSize: { min: 1, max: 4096 },
  offset: { min: 0, max: 65536 },
  maxColors: { min: 1, max: 256 },
  alphaThreshold: { min: 0, max: 255 },
  /** Host colours kept (the first ones, after dropping invalid entries and duplicate ids). */
  hostColors: 256,
  /** Edits kept (the first ones by id). */
  edits: 512,
  /** Length of an id (host colour or edit). */
  idLength: 64,
});

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  return Math.round(clampNumber(value, min, max, fallback));
}

/** `[r, g, b]` with channels clamped to 0..255 and rounded (a missing or mistyped channel is 0), or null if not an array of 3+. */
function normalizeRgb(value: unknown): Rgb | null {
  if (!Array.isArray(value) || value.length < 3) return null;
  return [clampInt(value[0], 0, 255, 0), clampInt(value[1], 0, 255, 0), clampInt(value[2], 0, 255, 0)];
}

function normalizeId(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= LIMITS.idLength ? value : null;
}

const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function normalizeOverrides(value: unknown): PaletteOverride[] {
  if (!Array.isArray(value)) return [];
  // Last entry wins for a given index (same as repeated `Map.set`).
  const byIndex = new Map<number, Rgb>();
  for (const item of value as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const { index, rgb } = item as { index?: unknown; rgb?: unknown };
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) continue;
    const channels = normalizeRgb(rgb);
    if (channels) byIndex.set(index, channels);
  }
  return Array.from(byIndex, ([index, rgb]) => ({ index, rgb })).sort((a, b) => a.index - b.index);
}

function normalizeHostColors(value: unknown): HostColor[] {
  if (!Array.isArray(value)) return [];
  const out: HostColor[] = [];
  const ids = new Set<string>();
  (value as unknown[]).forEach((item, position) => {
    if (out.length >= LIMITS.hostColors) return;
    const isObject = typeof item === 'object' && item !== null && !Array.isArray(item);
    const rgb = normalizeRgb(isObject ? (item as { rgb?: unknown }).rgb : item);
    if (!rgb) return;
    const id = (isObject ? normalizeId((item as { id?: unknown }).id) : null) ?? `host-${position}`;
    if (ids.has(id)) return; // first one wins: the host's order is meaningful
    ids.add(id);
    out.push({ id, rgb });
  });
  return out;
}

function normalizeEdits(value: unknown): PaletteEdit[] {
  if (!Array.isArray(value)) return [];
  // Last entry wins for a given id, then sorted by id: the order of the input never matters.
  const byId = new Map<string, PaletteEdit>();
  for (const item of value as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const e = item as Record<string, unknown>;
    const id = normalizeId(e.id);
    if (id === null) continue;
    const rgb = normalizeRgb(e.rgb);
    const anchor = normalizeRgb(e.anchor) ?? rgb;
    if (!anchor) continue;
    const mergeInto = normalizeId(e.mergeInto);
    byId.set(id, {
      id,
      anchor,
      rgb,
      locked: e.locked === true,
      deleted: e.deleted === true,
      mergeInto: mergeInto === id ? null : mergeInto,
      added: e.added === true,
    });
  }
  return Array.from(byId.values())
    .sort((a, b) => byString(a.id, b.id))
    .slice(0, LIMITS.edits);
}

function normalizePalette(input: EngineOptionsInput): PaletteOptions {
  const raw: unknown = input.palette;
  const p = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  // v1 (explicit, or no version at all) stored rank-based overrides at the top level.
  const isV1 = input.version === 1 || input.version === undefined;
  const legacy = p.legacyOverrides !== undefined ? p.legacyOverrides : isV1 ? input.paletteOverrides : undefined;
  return {
    source: PALETTE_SOURCES.includes(p.source as PaletteSource) ? (p.source as PaletteSource) : DEFAULT_PALETTE_OPTIONS.source,
    hostColors: normalizeHostColors(p.hostColors),
    limitHostColors: typeof p.limitHostColors === 'boolean' ? p.limitHostColors : DEFAULT_PALETTE_OPTIONS.limitHostColors,
    edits: normalizeEdits(p.edits),
    legacyOverrides: normalizeOverrides(legacy),
  };
}

/**
 * Fill defaults, clamp every value to its supported range and migrate older versions. Never throws:
 * unknown, mistyped or non-finite values fall back to the default. The result is a fresh object that
 * survives `JSON.parse(JSON.stringify(x))` unchanged, and `normalizeOptions(normalizeOptions(x))`
 * deep-equals `normalizeOptions(x)`.
 *
 * v1 -> v2: `paletteOverrides` (rank-based) becomes `palette.legacyOverrides`, which renders exactly as v1 did;
 * `anchorLegacyOverrides()` turns them into stable edits once a result is available.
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
    metric: COLOR_METRIC_NAMES.includes(src.metric as ColorMetricName) ? (src.metric as ColorMetricName) : d.metric,
    palette: normalizePalette(src),
  };
}
