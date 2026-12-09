// The logic of <pc-palette>, free of the DOM so that Vitest can run it: settings of the palette (the part of the engine
// options the panel owns), the edits it records (thin wrappers of the engine helpers), and what the swatches show.
import {
  DEFAULT_METRIC,
  LIMITS,
  addPaletteColor,
  deletePaletteColor,
  lockPaletteColor,
  mergePaletteColors,
  normalizeOptions,
  parsePalette,
  resetPaletteColor,
  rgbToHex,
  setPaletteColor,
} from '../../engine';
import type { EngineOptions, HostColorInput, PaletteEntry, PaletteFormat, PaletteSource, ProcessResult, Rgb } from '../../engine';
import type { PcTranslator } from '../../i18n';

/** The engine options the palette panel owns: the colour budget and the palette (source, host colours, edits). */
export type PaletteSettings = Pick<EngineOptions, 'maxColors' | 'palette'>;

/**
 * A colour of the palette of the host application: a hex string (`#rrggbb`, `rrggbb`, `#rgb`), `[r, g, b]`, or an object
 * with the colour as `rgb` (or `hex`) and the host's own identifier (`id`, given back by the engine as the entry's `id`).
 */
export type HostPaletteInput = string | Rgb | { id?: string; rgb?: Rgb | string; hex?: string; name?: string };

/** What `pcPaletteHighlight` carries: the id of the entry the pointer or the focus is on (null: none). */
export interface PaletteHighlightDetail {
  id: string | null;
}

/** The palette file formats the panel imports, by file extension. */
export const PALETTE_FILE_EXTENSIONS: Readonly<Record<string, PaletteFormat>> = { gpl: 'gpl', hex: 'hex', pal: 'pal' };

/** Colour counts the range offers: 1 to 64, more when the settings already ask for more (added colours raise the budget). */
export const RANGE_MIN = 1;
export const RANGE_BASE_MAX = 64;

export const rangeMax = (maxColors: number): number => Math.min(LIMITS.maxColors.max, Math.max(RANGE_BASE_MAX, maxColors));

// ---------------------------------------------------------------------------------------------------------------------
// Colours

/** `#rrggbb`, `rrggbb`, `#rgb` or `rgb` (any case, surrounding spaces) → RGB; null when it is not a colour. */
export function parseHexColor(text: string): Rgb | null {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(text.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = [...h].map(ch => ch + ch).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export const toHex = (rgb: Rgb): string => rgbToHex(rgb[0], rgb[1], rgb[2]);

function toRgb(value: unknown): Rgb | null {
  if (typeof value === 'string') return parseHexColor(value);
  if (Array.isArray(value) && value.length === 3 && value.every(v => typeof v === 'number' && Number.isFinite(v))) {
    return value.map(v => Math.max(0, Math.min(255, Math.round(v)))) as Rgb;
  }
  return null;
}

/** The colours of a host palette as the engine takes them; entries that are not colours are dropped. */
export function hostColorsFromInput(input: readonly HostPaletteInput[] | null | undefined): HostColorInput[] {
  if (!Array.isArray(input)) return [];
  const colors: HostColorInput[] = [];
  (input as unknown[]).forEach((item, position) => {
    const isObject = typeof item === 'object' && item !== null && !Array.isArray(item);
    const object = item as { id?: unknown; rgb?: unknown; hex?: unknown };
    const rgb = isObject ? (toRgb(object.rgb) ?? toRgb(object.hex)) : toRgb(item);
    if (!rgb) return;
    // Without an id of its own, a colour is `host-<position in the host's list>`, as the engine names them.
    const id = isObject && typeof object.id === 'string' && object.id !== '' ? object.id : `host-${position}`;
    colors.push({ id, rgb });
  });
  return colors;
}

/** The text colour that reads on a colour: dark text on a light colour and the other way round. */
export function readableOn(rgb: Rgb): 'dark' | 'light' {
  return (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000 >= 140 ? 'dark' : 'light';
}

/**
 * A share of the image in the format of the language: `12,5 %` in French, `12.5%` in English; `< 0,1 %` for a tiny share;
 * `0 %` when there is no pixel at all. One decimal below 10 %, none above.
 */
export function formatPercent(count: number, total: number, tr: PcTranslator): string {
  if (total <= 0 || count <= 0) return tr.t('format.percent', { value: tr.number(0) });
  const value = (count / total) * 100;
  if (value < 0.1) return tr.t('format.percentBelow', { value: tr.number(0.1, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });
  const digits = value >= 10 ? 0 : 1;
  return tr.t('format.percent', { value: tr.number(value, { minimumFractionDigits: digits, maximumFractionDigits: digits }) });
}

// ---------------------------------------------------------------------------------------------------------------------
// Settings

const extract = (o: EngineOptions): PaletteSettings => ({ maxColors: o.maxColors, palette: o.palette });

/** The palette settings of the engine options. */
export const paletteSettingsOf = (options: EngineOptions): PaletteSettings => extract(options);

/** Settings from the options of the engine (normalised). The host palette, when given, is the source. */
export function createPaletteSettings(hostPalette?: readonly HostPaletteInput[] | null): PaletteSettings {
  const hostColors = hostColorsFromInput(hostPalette);
  return extract(normalizeOptions({ palette: { source: hostColors.length > 0 ? 'host' : 'auto', hostColors } }));
}

function update(settings: PaletteSettings, change: (options: EngineOptions) => EngineOptions): PaletteSettings {
  return extract(change(normalizeOptions(settings)));
}

/** The host palette changed (a new `hostPalette`, an imported file): it replaces the colours, and the edits of the old one go. */
export function withHostColors(settings: PaletteSettings, hostColors: readonly HostColorInput[], adopt = true): PaletteSettings {
  const o = normalizeOptions(settings);
  const next = normalizeOptions({
    ...o,
    palette: { ...o.palette, hostColors: [...hostColors], edits: [], source: hostColors.length === 0 ? 'auto' : adopt ? 'host' : o.palette.source },
  });
  return extract(next);
}

export function withSource(settings: PaletteSettings, source: PaletteSource): PaletteSettings {
  // Without host colours there is nothing to use as a host palette.
  const o = normalizeOptions(settings);
  if (source !== 'auto' && o.palette.hostColors.length === 0) return settings;
  return update(settings, options => ({ ...options, palette: { ...options.palette, source } }));
}

export const withMaxColors = (settings: PaletteSettings, maxColors: number): PaletteSettings => update(settings, o => normalizeOptions({ ...o, maxColors }));

export const withLimitHostColors = (settings: PaletteSettings, limit: boolean): PaletteSettings =>
  update(settings, o => ({ ...o, palette: { ...o.palette, limitHostColors: limit } }));

/** The settings with no edit: a new image starts from the computed (or host) colours again. */
export const withoutEdits = (settings: PaletteSettings): PaletteSettings => update(settings, o => ({ ...o, palette: { ...o.palette, edits: [] } }));

// ---------------------------------------------------------------------------------------------------------------------
// Edits (one per button of the panel)

/** Replaces the colour of an entry; `null` gives the computed one back. */
export const recolor = (settings: PaletteSettings, entry: PaletteEntry, rgb: Rgb | null): PaletteSettings => extract(setPaletteColor(settings, entry, rgb));

export const setLocked = (settings: PaletteSettings, entry: PaletteEntry, locked: boolean): PaletteSettings => extract(lockPaletteColor(settings, entry, locked));

/** Deletes an entry. An added colour just goes away, and gives back the place `addColor` made for it in the budget. */
export function removeEntry(settings: PaletteSettings, entry: PaletteEntry): PaletteSettings {
  const next = extract(deletePaletteColor(settings, entry));
  return entry.source === 'added' ? withMaxColors(next, next.maxColors - 1) : next;
}

export const resetEntry = (settings: PaletteSettings, id: string): PaletteSettings => extract(resetPaletteColor(settings, id));

/** The cells of `from` take `into`. */
export const mergeEntries = (settings: PaletteSettings, from: PaletteEntry, into: PaletteEntry): PaletteSettings => extract(mergePaletteColors(settings, from, into));

/** Adds a colour. It is a fixed colour that counts in the budget, so the budget goes up by one to leave the others their place. */
export function addColor(settings: PaletteSettings, rgb: Rgb): { settings: PaletteSettings; id: string } {
  const { options, id } = addPaletteColor(settings, rgb);
  return { settings: extract(normalizeOptions({ ...options, maxColors: Math.min(LIMITS.maxColors.max, options.maxColors + 1) })), id };
}

/** Why a palette file was refused: not a palette extension, not a valid file of its format, or no colour in it. */
export type PaletteImportErrorCode = 'unsupported' | 'invalid' | 'empty';

/** A palette file that cannot be imported. The UI shows a message for its `code` (the `message` is for developers). */
export class PaletteImportError extends Error {
  constructor(
    readonly code: PaletteImportErrorCode,
    readonly fileName: string,
    readonly format?: PaletteFormat,
  ) {
    super(`Cannot import the palette file "${fileName}": ${code}`);
    this.name = 'PaletteImportError';
  }
}

/** Replaces the host palette by the colours of a palette file (`.gpl`, `.hex`, `.pal`). Throws a `PaletteImportError` on a bad file. */
export function importPaletteFile(settings: PaletteSettings, fileName: string, text: string): { settings: PaletteSettings; count: number; truncated: boolean } {
  const extension = /\.([^.]+)$/.exec(fileName)?.[1]?.toLowerCase() ?? '';
  const format = PALETTE_FILE_EXTENSIONS[extension];
  if (!format) throw new PaletteImportError('unsupported', fileName);
  let colors: Rgb[];
  try {
    colors = parsePalette(format, text).colors;
  } catch {
    throw new PaletteImportError('invalid', fileName, format);
  }
  if (colors.length === 0) throw new PaletteImportError('empty', fileName, format);
  const kept = colors.slice(0, LIMITS.hostColors);
  return {
    settings: withHostColors(
      settings,
      kept.map(rgb => ({ rgb })),
    ),
    count: kept.length,
    truncated: kept.length < colors.length,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// What the panel shows

/** A swatch of the grid: an entry of the result, with the state the indicators and the buttons read. */
export interface Swatch {
  entry: PaletteEntry;
  id: string;
  index: number;
  hex: string;
  rgb: Rgb;
  count: number;
  percent: string;
  /** Usage relative to the most used colour (0 to 1), to size the usage bar. */
  weight: number;
  locked: boolean;
  edited: boolean;
  added: boolean;
  host: boolean;
  /** An edit exists for this entry: it can be reset. */
  resettable: boolean;
  /** At least one other colour remains: the engine ignores the deletion of the last one. */
  deletable: boolean;
}

export function swatchesOf(result: Pick<ProcessResult, 'palette'> | undefined, settings: PaletteSettings, tr: PcTranslator): Swatch[] {
  const palette = result?.palette ?? [];
  const total = palette.reduce((sum, entry) => sum + entry.count, 0);
  const most = palette.reduce((max, entry) => Math.max(max, entry.count), 0);
  const editIds = new Set(settings.palette.edits.map(e => e.id));
  return palette.map(entry => ({
    entry,
    id: entry.id,
    index: entry.index,
    hex: entry.hex.toUpperCase(),
    rgb: entry.rgb,
    count: entry.count,
    percent: formatPercent(entry.count, total, tr),
    weight: most > 0 ? entry.count / most : 0,
    locked: entry.locked,
    edited: entry.edited,
    added: entry.source === 'added',
    host: entry.source === 'host',
    resettable: editIds.has(entry.id) && entry.source !== 'added',
    deletable: palette.length > 1,
  }));
}

/** The colour and the states of a swatch, in the language of `tr`: its accessible name (`#DC1E1E, locked, edited`). */
export function swatchName(swatch: Swatch, tr: PcTranslator): string {
  return [swatch.hex, ...swatchStates(swatch, tr)].join(', ');
}

/** The states of a swatch, as its accessible name says them (`locked`, `edited`, `added`). */
function swatchStates(swatch: Swatch, tr: PcTranslator): string[] {
  return [swatch.locked && tr.t('palette.swatch.locked'), swatch.edited && tr.t('palette.swatch.edited'), swatch.added && tr.t('palette.swatch.added')].filter(
    (state): state is string => !!state,
  );
}

/** How much of the image a swatch covers (`340 pixels, 12%`). */
export function swatchUsage(swatch: Swatch, tr: PcTranslator): string {
  return tr.t('palette.usage', { count: swatch.count, percent: swatch.percent });
}

/** The whole sentence: colour, usage and states. */
export function describeSwatch(swatch: Swatch, tr: PcTranslator): string {
  return [swatch.hex, swatchUsage(swatch, tr), ...swatchStates(swatch, tr)].join(', ');
}

/** A colour the user removed or merged: gone from the palette of the result, kept as an edit that can be undone. */
export interface RetiredColor {
  id: string;
  rgb: Rgb;
  hex: string;
  kind: 'deleted' | 'merged';
  /** The colour it was merged into, when known. */
  into?: { id: string; hex: string };
}

export function retiredColors(result: Pick<ProcessResult, 'palette'> | undefined, settings: PaletteSettings): RetiredColor[] {
  const edits = settings.palette.edits;
  const colorOf = (id: string): Rgb | null => {
    const entry = result?.palette.find(e => e.id === id);
    if (entry) return entry.rgb;
    const edit = edits.find(e => e.id === id);
    if (edit) return edit.rgb ?? edit.anchor;
    return settings.palette.hostColors.find(h => h.id === id)?.rgb ?? null;
  };
  const retired: RetiredColor[] = [];
  for (const edit of edits) {
    if (!edit.deleted && !edit.mergeInto) continue;
    const rgb = colorOf(edit.id) ?? edit.anchor;
    const target = edit.mergeInto ? colorOf(edit.mergeInto) : null;
    retired.push({
      id: edit.id,
      rgb,
      hex: toHex(rgb),
      kind: edit.mergeInto ? 'merged' : 'deleted',
      ...(edit.mergeInto && target ? { into: { id: edit.mergeInto, hex: toHex(target) } } : {}),
    });
  }
  return retired;
}

/** Edits that found nothing in the image (their colour left it) and are not shown as swatches or as retired colours. */
export function pendingEditCount(result: Pick<ProcessResult, 'unmatchedEdits'> | undefined, settings: PaletteSettings): number {
  const ids = new Set(result?.unmatchedEdits ?? []);
  return settings.palette.edits.filter(e => ids.has(e.id) && !e.deleted && !e.mergeInto).length;
}

/** The index in `result.palette` to highlight in the viewport for an entry id (null for none). */
export function indexOfEntry(result: Pick<ProcessResult, 'palette'> | undefined, id: string | null | undefined): number | null {
  if (!id) return null;
  return result?.palette.find(e => e.id === id)?.index ?? null;
}

/** What the eyedropper of the viewport sends (the part of `PickColorDetail` the palette reads). */
export interface PickedColor {
  rgb: Rgb;
  alpha: number;
  paletteIndex?: number;
}

/**
 * The entry a picked pixel belongs to: the one of its palette index for a pixel of the result, else (a pixel of the
 * source) the entry nearest in colour. A transparent pixel belongs to none.
 */
export function entryForPick(palette: readonly PaletteEntry[], pick: PickedColor, alphaThreshold = 128): PaletteEntry | null {
  if (pick.paletteIndex !== undefined) return palette.find(e => e.index === pick.paletteIndex) ?? null;
  if (pick.alpha < alphaThreshold || palette.length === 0) return null;
  let best: PaletteEntry | null = null;
  let bestDistance = Infinity;
  for (const entry of palette) {
    const d = DEFAULT_METRIC.distSq(pick.rgb[0], pick.rgb[1], pick.rgb[2], entry.rgb[0], entry.rgb[1], entry.rgb[2]);
    if (d < bestDistance) {
      bestDistance = d;
      best = entry;
    }
  }
  return best;
}

/** The id to keep selected after a recompute: the same one if it is still there, else none. */
export const keepSelection = (palette: readonly PaletteEntry[], id: string | null): string | null => (id && palette.some(e => e.id === id) ? id : null);
