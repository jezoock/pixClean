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

/** Colour distance used for quantisation and palette matching. */
export type ColorMetricName = 'redmean' | 'oklab';

export const COLOR_METRIC_NAMES: readonly ColorMetricName[] = ['redmean', 'oklab'];

export type SamplingMode = 'mode' | 'center' | 'median' | 'average';

export const SAMPLING_MODES: readonly SamplingMode[] = ['mode', 'center', 'median', 'average'];

/**
 * v1 colour override, kept as `palette.legacyOverrides` by the v1 -> v2 migration.
 * `index` is a rank in the frequency-sorted output palette, so it is NOT stable:
 * convert these to anchored edits with `anchorLegacyOverrides()` as soon as a result is available.
 */
export interface PaletteOverride {
  index: number;
  rgb: Rgb;
}

/**
 * Where the palette comes from.
 * - `auto`: K-Means++ on the image, `maxColors` colours.
 * - `host`: the host palette (`hostColors`) is used as is; every cell takes its nearest host colour.
 * - `seeded`: K-Means++ whose free centroids start from the most used host colours (and keep their ids).
 */
export type PaletteSource = 'auto' | 'host' | 'seeded';

export const PALETTE_SOURCES: readonly PaletteSource[] = ['auto', 'host', 'seeded'];

/** A colour of the palette supplied by the host editor. `id` is the host's own identifier for it. */
export interface HostColor {
  id: string;
  rgb: Rgb;
}

/**
 * A user edit of one palette entry, keyed by the entry's stable `id`.
 *
 * Non-locked edits find their entry again after a recompute by colour: the entry is the cluster whose
 * computed colour is nearest to `anchor` (within the metric's match threshold), or, for a host colour, the
 * entry with the same id. Locked and added edits are fixed centroids and need no matching.
 */
export interface PaletteEdit {
  id: string;
  /** Computed colour of the entry when it was (last) edited. For an added colour, its colour. */
  anchor: Rgb;
  /** Replacement output colour, or null to keep the computed one. */
  rgb: Rgb | null;
  /** Fixed centroid at `rgb ?? anchor`: never moves, kept in the palette across recomputes (even if unused). */
  locked: boolean;
  /** The entry is removed; each of its cells goes to its nearest remaining entry. */
  deleted: boolean;
  /** Id of the entry this one is merged into (its cells take that entry), or null. */
  mergeInto: string | null;
  /** A colour added by the user (not produced by quantisation): a fixed centroid like a locked one. */
  added: boolean;
}

/**
 * How the background is found.
 * - `off`: nothing is removed (default).
 * - `auto`: detected from the border cells (a flat colour or a smooth gradient).
 * - `color`: the colours in `background.colors`.
 * - `point`: the colour of the cell under `background.point` (source pixel coordinates).
 */
export type BackgroundMode = 'off' | 'auto' | 'color' | 'point';

export const BACKGROUND_MODES: readonly BackgroundMode[] = ['off', 'auto', 'color', 'point'];

/** A position in the source image, in source pixels. */
export interface BackgroundPoint {
  x: number;
  y: number;
}

/** Background removal: matching cells become transparent before quantisation (they never count toward `maxColors`). */
export interface BackgroundOptions {
  mode: BackgroundMode;
  /** `color` mode: the background colours (at most 8, no duplicates). */
  colors: Rgb[];
  /** `point` mode: where the background colour is picked, or null (then nothing is removed). */
  point: BackgroundPoint | null;
  /**
   * Largest difference (0..255) on any RGB channel for a cell to count as background: against the target colour,
   * or, when following a gradient (`auto` on a gradient, `point`), against the neighbouring background cell.
   */
  tolerance: number;
  /** true: only background connected to the image edges (or to the picked point); false: every matching cell. */
  connectedOnly: boolean;
}

export interface PaletteOptions {
  source: PaletteSource;
  /** The host palette, in the host's order (ids unique). Used by the `host` and `seeded` sources. */
  hostColors: HostColor[];
  /** `host` source only: keep at most `maxColors` colours, the most used ones (locked ones always kept). */
  limitHostColors: boolean;
  /** At most one edit per id, sorted by id. */
  edits: PaletteEdit[];
  /** Rank-based overrides migrated from v1 options, applied as v1 did. At most one per index, sorted by index. */
  legacyOverrides: PaletteOverride[];
}

/**
 * Optional clean-up of the quantised index grid, after despeckle. One flag per rule (all off by default), so later
 * rules can be added without a new options version.
 */
export interface CleanupOptions {
  /** Pixel-perfect 1-px lines: remove doubled L corners and straighten single-cell bumps (see `cleanup.ts`). */
  pixelPerfect: boolean;
}

/**
 * Size of the rendered image (`ProcessResult.image`). `indices` and the palette are always at grid resolution.
 * - `grid`: one pixel per cell (default).
 * - `scale`: every cell is a `output.scale` x `output.scale` block.
 * - `source`: the source image's size. Every cell is a block aligned on the grid (`pixelSize`, offsets); the
 *   cells at the edges extend to the image border, so a partial edge cell is filled with its colour.
 */
export type OutputMode = 'grid' | 'scale' | 'source';

export const OUTPUT_MODES: readonly OutputMode[] = ['grid', 'scale', 'source'];

export interface OutputOptions {
  mode: OutputMode;
  /** Rendered pixels per cell side for `scale` mode: integer 1..64. Kept (normalised) in the other modes too. */
  scale: number;
}

/**
 * Size and mapping of `ProcessResult.image`, so that a UI or an exporter can go back to the cells.
 * Cell `(gx, gy)` covers the rendered columns `[bx(gx), bx(gx + 1))` and rows `[by(gy), by(gy + 1))`, where
 * `bx(k) = round(offsetX + k * scale)`, except `bx(0) = 0` and `bx(gridWidth) = width` (same on the y axis).
 * In `grid` and `scale` modes `offsetX`/`offsetY` are 0 and `scale` is an integer, so this is `k * scale`.
 */
export interface OutputInfo {
  mode: OutputMode;
  /** Size of `ProcessResult.image`. */
  width: number;
  height: number;
  /** Rendered pixels per cell: 1 in `grid` mode, `output.scale` in `scale` mode, the grid's `pixelSize` in `source` mode (may be fractional). */
  scale: number;
  /** Rendered position of the grid origin: 0 in `grid` and `scale` modes, the grid offset in `source` mode. */
  offsetX: number;
  offsetY: number;
}

/** Fully-resolved, JSON-serialisable engine options. Produce one with `normalizeOptions()`. */
export interface EngineOptions {
  version: 5;
  /** Source pixels per logical pixel (>= 1, may be fractional). */
  pixelSize: number;
  /** Grid phase in source pixels (>= 0). */
  offsetX: number;
  offsetY: number;
  samplingMode: SamplingMode;
  /** Palette size budget (integer, 1..256): fixed colours (locked, added, host) count first. */
  maxColors: number;
  /** Alpha (0..255) at or above which a source pixel counts as opaque. */
  alphaThreshold: number;
  despeckle: boolean;
  /** Clean-up rules run on the index grid after despeckle. */
  cleanup: CleanupOptions;
  background: BackgroundOptions;
  /** Colour distance (and, for `oklab`, the space in which K-means averages centroids). */
  metric: ColorMetricName;
  palette: PaletteOptions;
  /** Size of the rendered image (`ProcessResult.image`). The palette and `indices` are unaffected. */
  output: OutputOptions;
}

/** A host colour as callers may pass it: `{ id?, rgb }` or a bare `[r, g, b]` (id defaults to `host-<position>`). */
export type HostColorInput = Rgb | { id?: string; rgb: Rgb };

/** An edit as callers may pass it: only `id` and `anchor` (or `rgb`) are needed. */
export type PaletteEditInput = Partial<PaletteEdit> & { id: string };

export interface PaletteOptionsInput {
  source?: PaletteSource;
  hostColors?: HostColorInput[];
  limitHostColors?: boolean;
  edits?: PaletteEditInput[];
  legacyOverrides?: PaletteOverride[];
}

export type BackgroundOptionsInput = Partial<Omit<BackgroundOptions, 'point'>> & { point?: BackgroundPoint | null };

/** What callers may pass in: everything optional, untrusted values tolerated, v1 to v4 options accepted. */
export type EngineOptionsInput = Partial<Omit<EngineOptions, 'version' | 'palette' | 'background' | 'output' | 'cleanup'>> & {
  version?: number;
  cleanup?: Partial<CleanupOptions>;
  background?: BackgroundOptionsInput;
  palette?: PaletteOptionsInput;
  output?: Partial<OutputOptions>;
  /** v1 only (`version` 1 or absent): migrated to `palette.legacyOverrides`. */
  paletteOverrides?: PaletteOverride[];
};

export interface GridParams {
  pixelSize: number;
  offsetX: number;
  offsetY: number;
}

export type PaletteEntrySource = 'auto' | 'host' | 'added';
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
  /** Position in the palette, the value used in `ProcessResult.indices`. Changes between runs; use `id`. */
  index: number;
  /** Stable identity: the edit's id, the host colour's id, or an id carried over from `previousPalette`. */
  id: string;
  /** Output colour (with the user's override, if any). */
  rgb: Rgb;
  hex: string;
  /** Number of logical pixels using this entry (0 is possible for locked and added colours). */
  count: number;
  /** Colour computed by quantisation (or the host colour), before any override. Use it as an edit's anchor. */
  baseRgb: Rgb;
  source: PaletteEntrySource;
  locked: boolean;
  /** An override colour is applied. */
  edited: boolean;
}

/** What `previousPalette` needs from a previous result's entries. */
export interface PaletteRef {
  id: string;
  rgb: Rgb;
  baseRgb?: Rgb;
}

export interface ProcessContext {
  /**
   * Palette of the previous result. Unedited entries take the id of the previous entry nearest in colour
   * (within the match threshold), so a UI keeps its selection across recomputes. Ids only, never colours.
   */
  previousPalette?: readonly PaletteRef[];
}

/** Which cells background removal made transparent. */
export interface BackgroundResult {
  /** One byte per logical pixel, row-major: 1 where the cell was removed as background (all 0 when off). */
  mask: Uint8Array;
  /** Number of removed cells (the ones set in `mask`). */
  count: number;
  /**
   * The colours the background was matched against: the detected ones in `auto` (one for a flat background,
   * up to 8 samples along a gradient), the given or picked ones otherwise. Empty when nothing was found.
   */
  colors: Rgb[];
}

export interface ProcessResult {
  gridWidth: number;
  gridHeight: number;
  /** One entry per logical pixel, row-major: -1 for transparent, otherwise a palette index. */
  indices: Int16Array;
  /** RGBA image at output resolution: `output.width` x `output.height` (1 px per cell in `grid` mode). */
  image: PixelBuffer;
  /** Size and cell mapping of `image`. */
  output: OutputInfo;
  /** Sorted by descending count (ties: quantisation order). */
  palette: PaletteEntry[];
  /** Cells removed by background removal; `indices` is -1 there. */
  background: BackgroundResult;
  /** Ids of the edits that found no entry in this run (they stay in the options and may apply again later). */
  unmatchedEdits: string[];
}
