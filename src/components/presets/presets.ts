/**
 * Presets: named sets of engine options that do not depend on the image. A preset is plain JSON, the `EngineOptions`
 * minus what belongs to one image or to the host: the grid period and phase (`pixelSize`, offsets: detected for each
 * image), the palette edits and legacy overrides, the host colours and the background point. Applying a preset keeps
 * those from the current options. The `grid` group (uniform or multi-pass recompute, whole pixels) is part of a preset.
 *
 * Presets stored before the `grid` group was part of them (options version 6 and older) get its defaults (uniform grid,
 * fractional pixels allowed): the behaviour they were saved with. Pure module: no DOM, no storage.
 */
import { OPTIONS_VERSION, normalizeOptions } from '../../engine';
import type { BackgroundMode, ColorMetricName, EngineOptions, GridOptions, OutputMode, PaletteSource, Rgb, SamplingMode } from '../../engine';
import { BUILTIN_MESSAGES } from '../../i18n';
import type { PcMessageKey, PcTranslator } from '../../i18n';

export interface PresetOptions {
  /** Version of the options this preset was written with: `normalizeOptions` migrates older ones. */
  version: number;
  samplingMode: SamplingMode;
  maxColors: number;
  alphaThreshold: number;
  despeckle: boolean;
  metric: ColorMetricName;
  background: { mode: BackgroundMode; colors: Rgb[]; tolerance: number; connectedOnly: boolean };
  palette: { source: PaletteSource; limitHostColors: boolean };
  output: { mode: OutputMode; scale: number };
  cleanup: { pixelPerfect: boolean };
  /** How the cells are placed (uniform or multi-pass) and whether the grid is in whole pixels. */
  grid: GridOptions;
}

export interface Preset {
  id: string;
  name: string;
  options: PresetOptions;
}

export const MAX_USER_PRESETS = 64;
export const MAX_NAME_LENGTH = 40;

/** The image-independent part of `options`. Always normalized: it deep-equals `presetOf(applyPreset(x, p))`. */
export function presetOf(options: EngineOptions | object): PresetOptions {
  const o = normalizeOptions(options as EngineOptions);
  return {
    version: OPTIONS_VERSION,
    samplingMode: o.samplingMode,
    maxColors: o.maxColors,
    alphaThreshold: o.alphaThreshold,
    despeckle: o.despeckle,
    metric: o.metric,
    background: { mode: o.background.mode, colors: o.background.colors.map(c => [...c] as Rgb), tolerance: o.background.tolerance, connectedOnly: o.background.connectedOnly },
    palette: { source: o.palette.source, limitHostColors: o.palette.limitHostColors },
    output: { mode: o.output.mode, scale: o.output.scale },
    cleanup: { pixelPerfect: o.cleanup.pixelPerfect },
    grid: { recompute: o.grid.recompute, wholePixels: o.grid.wholePixels, multipass: { ...o.grid.multipass } },
  };
}

/**
 * `current` with the settings of `preset`: the grid period and phase, the palette edits, the host colours and the
 * background point are kept (the size and the offsets are rounded when the preset turns whole pixels on).
 */
export function applyPreset(current: EngineOptions, preset: PresetOptions): EngineOptions {
  const p = presetOf(preset);
  return normalizeOptions({
    ...current,
    samplingMode: p.samplingMode,
    maxColors: p.maxColors,
    alphaThreshold: p.alphaThreshold,
    despeckle: p.despeckle,
    metric: p.metric,
    background: { ...p.background, point: current.background.point },
    palette: { ...current.palette, source: p.palette.source, limitHostColors: p.palette.limitHostColors },
    output: p.output,
    cleanup: { ...current.cleanup, ...p.cleanup },
    grid: p.grid,
  });
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Whether the options already have the settings of `preset` (what the preset menu shows as selected). */
export const matchesPreset = (options: EngineOptions, preset: PresetOptions): boolean => sameJson(presetOf(options), presetOf(preset));

const preset = (id: string, name: string, options: Partial<Omit<PresetOptions, 'version'>>): Preset => ({
  id,
  name,
  options: presetOf({
    ...options,
    background: { mode: 'off', ...options.background },
  }),
});

/** Presets shipped with the editor. They cannot be renamed or deleted. */
export const BUILTIN_PRESETS: readonly Preset[] = Object.freeze([
  // A crisp screenshot enlarged by a whole factor: every cell is already one flat colour, so keep the colours as they are.
  preset('builtin:screenshot', 'Capture d’écran upscalée', { samplingMode: 'mode', maxColors: 64, alphaThreshold: 128, despeckle: false, metric: 'redmean' }),
  // AI sprite, soft and noisy: average out the blur, merge near colours perceptually, drop stray pixels and a flat backdrop.
  preset('builtin:ai-sprite', 'Sprite IA flou', {
    samplingMode: 'median',
    maxColors: 16,
    alphaThreshold: 128,
    despeckle: true,
    metric: 'oklab',
    background: { mode: 'auto', colors: [], tolerance: 24, connectedOnly: true },
  }),
  // Change as little as possible: many colours, the centre of each cell, nothing removed.
  preset('builtin:faithful', 'Fidèle', { samplingMode: 'center', maxColors: 256, alphaThreshold: 128, despeckle: false, metric: 'redmean' }),
]);

export const isBuiltinId = (id: string): boolean => id.startsWith('builtin:');

/** The messages of the names of the built-in presets (their `name` is the French one, the one the user presets are checked against). */
type BuiltinNameKey = Extract<PcMessageKey, `preset.builtin.${string}`>;

const BUILTIN_NAME_KEYS: Readonly<Record<string, BuiltinNameKey>> = {
  'builtin:screenshot': 'preset.builtin.screenshot',
  'builtin:ai-sprite': 'preset.builtin.aiSprite',
  'builtin:faithful': 'preset.builtin.faithful',
};

/** The name of a preset as the menu shows it: a built-in one in the language of `tr`, a user one as the user named it. */
export function presetLabel(preset: Pick<Preset, 'id' | 'name'>, tr: PcTranslator): string {
  const key = BUILTIN_NAME_KEYS[preset.id];
  return key ? tr.t(key) : preset.name;
}

/** A name as stored: trimmed, inner whitespace collapsed, at most `MAX_NAME_LENGTH` characters. Empty means invalid. */
export const cleanName = (name: unknown): string => (typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH).trim() : '');

const sameName = (a: string, b: string): boolean => a.toLocaleLowerCase('fr') === b.toLocaleLowerCase('fr');

/** The names of the built-in presets in every built-in language: a user preset cannot take one of them. */
const builtinNames = (): string[] => [
  ...BUILTIN_PRESETS.map(p => p.name),
  ...Object.values(BUILTIN_MESSAGES).flatMap(pack => Object.values(BUILTIN_NAME_KEYS).map(key => pack[key])),
];

/** Whether `name` is taken by a built-in preset (in any built-in language) or a user preset other than `exceptId` (case-insensitive). */
export function nameTaken(name: string, presets: readonly Preset[], exceptId?: string): boolean {
  return builtinNames().some(builtin => sameName(builtin, name)) || presets.some(p => p.id !== exceptId && sameName(p.name, name));
}

const nextId = (presets: readonly Preset[]): string => {
  const used = presets.map(p => Number(/^user:(\d+)$/.exec(p.id)?.[1] ?? 0));
  return `user:${Math.max(0, ...used) + 1}`;
};

export type PresetError = 'empty' | 'taken' | 'full' | 'unknown';

export type PresetResult = { ok: true; presets: Preset[]; id: string } | { ok: false; error: PresetError };

/** The message of a refusal, in the language of `tr`. */
export function presetErrorMessage(error: PresetError, tr: PcTranslator): string {
  return error === 'full' ? tr.t('preset.error.full', { max: MAX_USER_PRESETS }) : tr.t(`preset.error.${error}`);
}

/** Adds a user preset with the settings of `options`. */
export function addPreset(presets: readonly Preset[], name: string, options: EngineOptions | PresetOptions): PresetResult {
  const clean = cleanName(name);
  if (!clean) return { ok: false, error: 'empty' };
  if (nameTaken(clean, presets)) return { ok: false, error: 'taken' };
  if (presets.length >= MAX_USER_PRESETS) return { ok: false, error: 'full' };
  const id = nextId(presets);
  return { ok: true, presets: [...presets, { id, name: clean, options: presetOf(options) }], id };
}

export function renamePreset(presets: readonly Preset[], id: string, name: string): PresetResult {
  const clean = cleanName(name);
  if (!presets.some(p => p.id === id)) return { ok: false, error: 'unknown' };
  if (!clean) return { ok: false, error: 'empty' };
  if (nameTaken(clean, presets, id)) return { ok: false, error: 'taken' };
  return { ok: true, id, presets: presets.map(p => (p.id === id ? { ...p, name: clean } : p)) };
}

export function deletePreset(presets: readonly Preset[], id: string): PresetResult {
  if (!presets.some(p => p.id === id)) return { ok: false, error: 'unknown' };
  return { ok: true, id, presets: presets.filter(p => p.id !== id) };
}

/** Every preset, built-ins first. */
export const allPresets = (user: readonly Preset[]): Preset[] => [...BUILTIN_PRESETS, ...user];

/**
 * User presets from untrusted data (storage, a host): invalid entries, built-in ids, duplicate ids or names are dropped,
 * names are cleaned and the options go through `normalizeOptions` (so an older version is migrated). Never throws.
 */
export function normalizePresets(value: unknown): Preset[] {
  if (!Array.isArray(value)) return [];
  const out: Preset[] = [];
  for (const item of value as unknown[]) {
    if (out.length >= MAX_USER_PRESETS) break;
    if (typeof item !== 'object' || item === null) continue;
    const { id, name, options } = item as Record<string, unknown>;
    const clean = cleanName(name);
    if (typeof id !== 'string' || !id || id.length > 64 || isBuiltinId(id) || !clean || typeof options !== 'object' || options === null) continue;
    if (out.some(p => p.id === id || sameName(p.name, clean)) || BUILTIN_PRESETS.some(p => sameName(p.name, clean))) continue;
    out.push({ id, name: clean, options: presetOf(options) });
  }
  return out;
}
