import { normalizeOptions } from '../../engine';
import type { BackgroundMode, BackgroundOptions, CleanupOptions, ColorMetricName, EngineOptions, GridDetection, OutputMode, OutputOptions, Rgb, SamplingMode } from '../../engine';
import { parseHexColor, toHex } from '../pc-palette/palette-model';

/**
 * The options the grid and export panels edit (the palette options are never part of such a change). `background` and
 * `output` are partial: only the given keys change.
 */
export type GridPatch = Partial<Pick<EngineOptions, 'pixelSize' | 'offsetX' | 'offsetY' | 'samplingMode' | 'alphaThreshold' | 'despeckle' | 'metric'>> & {
  background?: Partial<BackgroundOptions>;
  output?: Partial<OutputOptions>;
  cleanup?: Partial<CleanupOptions>;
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
  const { background, output, cleanup } = patch as { background?: unknown; output?: unknown; cleanup?: unknown };
  if (isRecord(background)) out.background = background;
  if (isRecord(output)) out.output = output;
  if (isRecord(cleanup)) out.cleanup = cleanup;
  return out as GridPatch;
}

/**
 * The options after a grid change: the patch is applied then everything is normalized (clamped, defaults). The palette
 * options (edits, host colours…) are carried over untouched, so changing the grid never wipes the user's palette edits.
 */
export function applyGridPatch(options: EngineOptions, patch: object): EngineOptions {
  const { background, output, cleanup, ...rest } = pickGridPatch(patch);
  return normalizeOptions({
    ...options,
    ...rest,
    background: { ...options.background, ...background },
    output: { ...options.output, ...output },
    cleanup: { ...options.cleanup, ...cleanup },
  });
}

/** The grid patch an auto-detection gives: the detected period and phase (a detection is usable as is in the options). */
export function detectionToPatch(detection: GridDetection): GridPatch {
  return { pixelSize: detection.pixelSize, offsetX: detection.offsetX, offsetY: detection.offsetY };
}

/** Confidence below which the image is probably not upscaled pixel art (see `GridDetection.confidence`). */
export const LOW_CONFIDENCE = 0.5;

const formatNumber = (value: number): string => String(Math.round(value * 100) / 100).replace('.', ',');

export interface DetectionSummary {
  /** `Taille 8 px · décalage 3 / 2`. */
  grid: string;
  /** `Confiance 92 %`. */
  confidence: string;
  /** Below `LOW_CONFIDENCE`: the panel warns that the detection is unreliable. */
  low: boolean;
}

/** The detected size/offset and the confidence, as French labels for the panel. */
export function summarizeDetection(detection: GridDetection): DetectionSummary {
  return {
    grid: `Taille ${formatNumber(detection.pixelSize)} px · décalage ${formatNumber(detection.offsetX)} / ${formatNumber(detection.offsetY)}`,
    confidence: `Confiance ${Math.round(detection.confidence * 100)} %`,
    low: detection.confidence < LOW_CONFIDENCE,
  };
}

export const SAMPLING_LABELS: Readonly<Record<SamplingMode, string>> = {
  mode: 'Couleur dominante',
  center: 'Centre de la cellule',
  median: 'Médiane',
  average: 'Moyenne',
};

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

export const METRIC_LABELS: Readonly<Record<ColorMetricName, string>> = {
  redmean: 'Rapide (redmean)',
  oklab: 'Perceptuelle (OKLab)',
};

export const BACKGROUND_LABELS: Readonly<Record<BackgroundMode, string>> = {
  off: 'Conserver le fond',
  auto: 'Détecter automatiquement',
  color: 'Couleurs choisies',
  point: 'Couleur d’un point',
};

export const OUTPUT_LABELS: Readonly<Record<OutputMode, string>> = {
  grid: 'Un pixel par cellule',
  scale: 'Agrandi (blocs)',
  source: 'Taille de la source',
};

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
