import {
  BACKGROUND_MODES,
  COLOR_METRIC_NAMES,
  GRID_ADAPT_MODES,
  GRID_EXTRA_MODES,
  GRID_RECOMPUTE_MODES,
  PALETTE_SOURCES,
  SAMPLING_MODES,
  type BackgroundMode,
  type BackgroundOptions,
  type BackgroundPoint,
  type CleanupOptions,
  type ColorMetricName,
  type EngineOptions,
  type EngineOptionsInput,
  type GridAdapt,
  type GridExtra,
  type GridOptions,
  type GridRecompute,
  type HostColor,
  type MultipassOptions,
  type PaletteEdit,
  type PaletteOptions,
  type PaletteOverride,
  type PaletteSource,
  type OutputMode,
  type OutputOptions,
  OUTPUT_MODES,
  type Rgb,
  type SamplingMode,
} from './types';

export const OPTIONS_VERSION = 7;

export const DEFAULT_PALETTE_OPTIONS: Readonly<PaletteOptions> = Object.freeze({
  source: 'auto',
  hostColors: Object.freeze([]) as unknown as HostColor[],
  limitHostColors: false,
  edits: Object.freeze([]) as unknown as PaletteEdit[],
  legacyOverrides: Object.freeze([]) as unknown as PaletteOverride[],
});

export const DEFAULT_BACKGROUND_OPTIONS: Readonly<BackgroundOptions> = Object.freeze({
  mode: 'off',
  colors: Object.freeze([]) as unknown as Rgb[],
  point: null,
  tolerance: 16,
  connectedOnly: true,
});

export const DEFAULT_CLEANUP_OPTIONS: Readonly<CleanupOptions> = Object.freeze({
  pixelPerfect: false,
});

export const DEFAULT_OUTPUT_OPTIONS: Readonly<OutputOptions> = Object.freeze({
  mode: 'grid',
  scale: 1,
});

export const DEFAULT_MULTIPASS_OPTIONS: Readonly<MultipassOptions> = Object.freeze({
  adapt: 'lines',
  tolerance: 0.95,
  maxPasses: 6,
  extra: 'keep-all',
});

export const DEFAULT_GRID_OPTIONS: Readonly<GridOptions> = Object.freeze({
  recompute: 'uniform',
  wholePixels: false,
  multipass: DEFAULT_MULTIPASS_OPTIONS as MultipassOptions,
});

export const DEFAULT_OPTIONS: Readonly<EngineOptions> = Object.freeze({
  version: OPTIONS_VERSION,
  pixelSize: 1,
  offsetX: 0,
  offsetY: 0,
  grid: DEFAULT_GRID_OPTIONS as GridOptions,
  samplingMode: 'mode',
  maxColors: 16,
  alphaThreshold: 128,
  despeckle: false,
  cleanup: DEFAULT_CLEANUP_OPTIONS as CleanupOptions,
  background: DEFAULT_BACKGROUND_OPTIONS as BackgroundOptions,
  metric: 'redmean',
  palette: DEFAULT_PALETTE_OPTIONS as PaletteOptions,
  output: DEFAULT_OUTPUT_OPTIONS as OutputOptions,
});

export const LIMITS = Object.freeze({
  pixelSize: { min: 1, max: 4096 },
  offset: { min: 0, max: 65536 },
  maxColors: { min: 1, max: 256 },
  alphaThreshold: { min: 0, max: 255 },
  backgroundTolerance: { min: 0, max: 255 },
  /** Background colours kept (the first ones, after dropping invalid and duplicate entries). */
  backgroundColors: 8,
  /** Host colours kept (the first ones, after dropping invalid entries and duplicate ids). */
  hostColors: 256,
  /** Edits kept (the first ones by id). */
  edits: 512,
  /** Length of an id (host colour or edit). */
  idLength: 64,
  /** `scale` output: rendered pixels per cell side. */
  outputScale: { min: 1, max: 64 },
  /** `scale` output: the scale is lowered so that neither side of the rendered image exceeds this many pixels. */
  outputSide: 16384,
  /** `grid.multipass.tolerance`: share of a cell's pixels that must belong to one colour. */
  multipassTolerance: { min: 0.5, max: 1 },
  /** `grid.multipass.maxPasses`. */
  multipassPasses: { min: 1, max: 32 },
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

function normalizeBackgroundColors(value: unknown): Rgb[] {
  if (!Array.isArray(value)) return [];
  const out: Rgb[] = [];
  for (const item of value as unknown[]) {
    if (out.length >= LIMITS.backgroundColors) break;
    const rgb = normalizeRgb(item);
    if (rgb && !out.some(c => c[0] === rgb[0] && c[1] === rgb[1] && c[2] === rgb[2])) out.push(rgb);
  }
  return out;
}

function normalizeBackgroundPoint(value: unknown): BackgroundPoint | null {
  if (typeof value !== 'object' || value === null) return null;
  const { x, y } = value as { x?: unknown; y?: unknown };
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x: Math.floor(clampNumber(x, 0, LIMITS.offset.max, 0)), y: Math.floor(clampNumber(y, 0, LIMITS.offset.max, 0)) };
}

function normalizeOutput(input: EngineOptionsInput): OutputOptions {
  const raw: unknown = input.output;
  const o = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_OUTPUT_OPTIONS;
  return {
    mode: OUTPUT_MODES.includes(o.mode as OutputMode) ? (o.mode as OutputMode) : d.mode,
    scale: clampInt(o.scale, LIMITS.outputScale.min, LIMITS.outputScale.max, d.scale),
  };
}

function normalizeGrid(input: EngineOptionsInput): GridOptions {
  const raw: unknown = input.grid;
  const g = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const rawMultipass: unknown = g.multipass;
  const m = (rawMultipass && typeof rawMultipass === 'object' && !Array.isArray(rawMultipass) ? rawMultipass : {}) as Record<string, unknown>;
  const d = DEFAULT_MULTIPASS_OPTIONS;
  return {
    recompute: GRID_RECOMPUTE_MODES.includes(g.recompute as GridRecompute) ? (g.recompute as GridRecompute) : DEFAULT_GRID_OPTIONS.recompute,
    wholePixels: typeof g.wholePixels === 'boolean' ? g.wholePixels : DEFAULT_GRID_OPTIONS.wholePixels,
    multipass: {
      adapt: GRID_ADAPT_MODES.includes(m.adapt as GridAdapt) ? (m.adapt as GridAdapt) : d.adapt,
      tolerance: clampNumber(m.tolerance, LIMITS.multipassTolerance.min, LIMITS.multipassTolerance.max, d.tolerance),
      maxPasses: clampInt(m.maxPasses, LIMITS.multipassPasses.min, LIMITS.multipassPasses.max, d.maxPasses),
      extra: GRID_EXTRA_MODES.includes(m.extra as GridExtra) ? (m.extra as GridExtra) : d.extra,
    },
  };
}

function normalizeBackground(input: EngineOptionsInput): BackgroundOptions {
  const raw: unknown = input.background;
  const b = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_BACKGROUND_OPTIONS;
  return {
    mode: BACKGROUND_MODES.includes(b.mode as BackgroundMode) ? (b.mode as BackgroundMode) : d.mode,
    colors: normalizeBackgroundColors(b.colors),
    point: normalizeBackgroundPoint(b.point),
    tolerance: clampInt(b.tolerance, LIMITS.backgroundTolerance.min, LIMITS.backgroundTolerance.max, d.tolerance),
    connectedOnly: typeof b.connectedOnly === 'boolean' ? b.connectedOnly : d.connectedOnly,
  };
}

function normalizeCleanup(input: EngineOptionsInput): CleanupOptions {
  const raw: unknown = input.cleanup;
  const c = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  return {
    pixelPerfect: typeof c.pixelPerfect === 'boolean' ? c.pixelPerfect : DEFAULT_CLEANUP_OPTIONS.pixelPerfect,
  };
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
 * v6 -> v7: `grid.wholePixels` is added (false, i.e. the v6 behaviour: fractional sizes and offsets allowed).
 * v5 -> v6: the `grid` group is added (`recompute: 'uniform'`, i.e. the v5 behaviour).
 * v4 -> v5: the `cleanup` group is added (every rule off, i.e. the v4 behaviour).
 * v3 -> v4: the `output` group is added (mode `grid`, i.e. the v3 behaviour: one pixel per cell).
 * v2 -> v3: the `background` group is added (mode `off`, i.e. the v2 behaviour).
 * v1 -> v2: `paletteOverrides` (rank-based) becomes `palette.legacyOverrides`, which renders exactly as v1 did;
 * `anchorLegacyOverrides()` turns them into stable edits once a result is available.
 */
export function normalizeOptions(input: EngineOptionsInput | null | undefined = {}): EngineOptions {
  const src: EngineOptionsInput = input && typeof input === 'object' ? input : {};
  const d = DEFAULT_OPTIONS;
  const samplingMode: SamplingMode = SAMPLING_MODES.includes(src.samplingMode as SamplingMode) ? (src.samplingMode as SamplingMode) : d.samplingMode;

  const grid = normalizeGrid(src);
  // `grid.wholePixels`: whole source pixels only (the limits are integers, so rounding after clamping stays within them).
  const whole = (value: number): number => (grid.wholePixels ? Math.round(value) : value);

  return {
    version: OPTIONS_VERSION,
    pixelSize: whole(clampNumber(src.pixelSize, LIMITS.pixelSize.min, LIMITS.pixelSize.max, d.pixelSize)),
    offsetX: whole(clampNumber(src.offsetX, LIMITS.offset.min, LIMITS.offset.max, d.offsetX)),
    offsetY: whole(clampNumber(src.offsetY, LIMITS.offset.min, LIMITS.offset.max, d.offsetY)),
    grid,
    samplingMode,
    maxColors: clampInt(src.maxColors, LIMITS.maxColors.min, LIMITS.maxColors.max, d.maxColors),
    alphaThreshold: clampInt(src.alphaThreshold, LIMITS.alphaThreshold.min, LIMITS.alphaThreshold.max, d.alphaThreshold),
    despeckle: typeof src.despeckle === 'boolean' ? src.despeckle : d.despeckle,
    cleanup: normalizeCleanup(src),
    background: normalizeBackground(src),
    metric: COLOR_METRIC_NAMES.includes(src.metric as ColorMetricName) ? (src.metric as ColorMetricName) : d.metric,
    palette: normalizePalette(src),
    output: normalizeOutput(src),
  };
}
