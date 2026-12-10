import { normalizeOptions } from '../../engine';
import type { BackgroundOptions, CleanupOptions, EngineOptions, GridDetection, GridGeometry, GridOptions, MultipassOptions, OutputOptions, Rgb } from '../../engine';
import type { PcTranslator } from '../../i18n';
import { parseHexColor, toHex } from '../pc-palette/palette-model';

/** A change of the `grid` group: only the given keys change (`multipass` too). */
export type GridGroupPatch = Partial<Omit<GridOptions, 'multipass'>> & { multipass?: Partial<MultipassOptions> };

/**
 * The options the grid and export panels edit (the palette options are never part of such a change). `background`,
 * `output`, `cleanup` and `grid` are partial: only the given keys change.
 */
export type GridPatch = Partial<Pick<EngineOptions, 'pixelSize' | 'offsetX' | 'offsetY' | 'samplingMode' | 'alphaThreshold' | 'despeckle' | 'metric'>> & {
  background?: Partial<BackgroundOptions>;
  output?: Partial<OutputOptions>;
  cleanup?: Partial<CleanupOptions>;
  grid?: GridGroupPatch;
};

const GRID_KEYS = ['pixelSize', 'offsetX', 'offsetY', 'samplingMode', 'alphaThreshold', 'despeckle', 'metric'] as const;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Keeps only the grid keys of `patch`: a patch that carries `palette` (or anything else) can never touch it. */
export function pickGridPatch(patch: object): GridPatch {
  const out: Record<string, unknown> = {};
  for (const key of GRID_KEYS) {
    const value = (patch as Record<string, unknown>)[key];
    if (value !== undefined) out[key] = value;
  }
  const { background, output, cleanup, grid } = patch as { background?: unknown; output?: unknown; cleanup?: unknown; grid?: unknown };
  if (isRecord(background)) out.background = background;
  if (isRecord(output)) out.output = output;
  if (isRecord(cleanup)) out.cleanup = cleanup;
  if (isRecord(grid)) out.grid = grid;
  return out as GridPatch;
}

/**
 * The history key of a change: its keys, nested ones as paths (`grid.multipass.tolerance`), sorted. Two changes of the
 * same setting in quick succession (a slider drag) have the same key and make one step; a change of another setting
 * does not merge into it.
 */
export function patchKey(patch: object): string {
  const paths: string[] = [];
  const walk = (value: object, prefix: string) => {
    for (const [key, child] of Object.entries(value)) {
      if (isRecord(child) && Object.keys(child).length > 0) walk(child, `${prefix}${key}.`);
      else paths.push(`${prefix}${key}`);
    }
  };
  walk(patch, '');
  return paths.sort().join(',');
}

/**
 * The options after a grid change: the patch is applied then everything is normalized (clamped, defaults). The palette
 * options (edits, host colours…) are carried over untouched, so changing the grid never wipes the user's palette edits.
 */
export function applyGridPatch(options: EngineOptions, patch: object): EngineOptions {
  const { background, output, cleanup, grid, ...rest } = pickGridPatch(patch);
  const multipass = isRecord(grid?.multipass) ? grid.multipass : undefined;
  return normalizeOptions({
    ...options,
    ...rest,
    background: { ...options.background, ...background },
    output: { ...options.output, ...output },
    cleanup: { ...options.cleanup, ...cleanup },
    // `grid.wholePixels` on: `normalizeOptions` rounds the size and the offsets, those of the patch and the current ones.
    grid: { ...options.grid, ...grid, multipass: { ...options.grid.multipass, ...multipass } },
  });
}

/** A value of a grid number field as the options will hold it: rounded with whole pixels on, as typed otherwise. */
export const gridFieldValue = (value: number, wholePixels: boolean): number => (wholePixels ? Math.round(value) : value);

/** The grid patch an auto-detection gives: the detected period and phase (a detection is usable as is in the options). */
export function detectionToPatch(detection: GridDetection): GridPatch {
  return { pixelSize: detection.pixelSize, offsetX: detection.offsetX, offsetY: detection.offsetY };
}

/** Confidence below which the image is probably not upscaled pixel art (see `GridDetection.confidence`). */
export const LOW_CONFIDENCE = 0.5;

export interface DetectionSummary {
  /** `Size 8 px · offset 3 / 2`. */
  grid: string;
  /** `Confidence 92%`. */
  confidence: string;
  /** Below `LOW_CONFIDENCE`: the panel warns that the detection is unreliable. */
  low: boolean;
}

/**
 * The detected size/offset and the confidence, as labels of the panel in the language of `tr`. With `wholePixels`, the
 * size and the offset are shown rounded, as they are applied.
 */
export function summarizeDetection(detection: GridDetection, tr: PcTranslator, wholePixels = false): DetectionSummary {
  const round = (value: number) => gridFieldValue(value, wholePixels);
  return {
    grid: tr.t('grid.detection.grid', { size: round(detection.pixelSize), x: round(detection.offsetX), y: round(detection.offsetY) }),
    confidence: tr.t('grid.detection.confidence', { value: tr.t('format.percent', { value: Math.round(detection.confidence * 100) }) }),
    low: detection.confidence < LOW_CONFIDENCE,
  };
}

/** The tolerance of the multi-pass grid (0.5..1) as the whole percentage its slider shows (50..100). */
export const tolerancePercent = (tolerance: number): number => Math.round(tolerance * 100);

/** A percentage of the tolerance slider back to the tolerance of the options. */
export const toleranceOfPercent = (percent: number): number => percent / 100;

export interface MultipassSummary {
  /** `3 passes`. */
  passes: string;
  /** `2 cells still mixed` / `No mixed cell`. */
  unclean: string;
  /** `Grid 24 × 18`. */
  size: string;
  /** `2 columns inserted · 1 row inserted` (only the non-zero counts), or null when nothing was inserted. */
  inserted: string | null;
  /** Some cells are still mixed: the panel shows the line as a warning. */
  warn: boolean;
}

/**
 * The status line of the multi-pass grid, from the geometry of a result in the language of `tr`, or null when the result
 * was computed on a uniform grid (nothing to report).
 */
export function summarizeMultipass(result: { gridWidth: number; gridHeight: number; grid: GridGeometry } | undefined, tr: PcTranslator): MultipassSummary | null {
  if (!result || result.grid.kind === 'uniform') return null;
  const { grid } = result;
  const unclean = grid.uncleanCells ?? 0;
  const columns = grid.insertedColumns.length;
  const rows = grid.insertedRows.length;
  return {
    passes: tr.t('grid.multipass.status.passes', { count: grid.passes }),
    unclean: unclean === 0 ? tr.t('grid.multipass.status.clean') : tr.t('grid.multipass.status.unclean', { count: unclean }),
    size: tr.t('grid.multipass.status.size', { width: String(result.gridWidth), height: String(result.gridHeight) }),
    inserted:
      columns + rows > 0
        ? [columns > 0 ? tr.t('grid.multipass.status.insertedColumns', { count: columns }) : '', rows > 0 ? tr.t('grid.multipass.status.insertedRows', { count: rows }) : '']
            .filter(Boolean)
            .join(' · ')
        : null,
    warn: unclean > 0,
  };
}

/** A debounced function: the last call within `delay` ms runs; `cancel()` drops the pending one (call it on disconnect). */
export interface Debounced<A extends unknown[]> {
  (...args: A): void;
  cancel(): void;
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, delay: number): Debounced<A> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wrapped = ((...args: A) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      fn(...args);
    }, delay);
  }) as Debounced<A>;
  wrapped.cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  return wrapped;
}

/** `#ff0000, #00ff00`: the background colours as the text field shows them. */
export const formatColorList = (colors: readonly Rgb[]): string => colors.map(toHex).join(', ');

/** The colours of a text of hex values separated by spaces, commas or semicolons, or null when one of them is invalid. */
export function parseColorList(text: string): Rgb[] | null {
  const parts = text.split(/[\s,;]+/).filter(Boolean);
  const colors: Rgb[] = [];
  for (const part of parts) {
    const rgb = parseHexColor(part);
    if (!rgb) return null;
    colors.push(rgb);
  }
  return colors;
}
