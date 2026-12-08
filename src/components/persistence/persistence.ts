/**
 * Persistence of the last settings and the user presets. The host can give its own `PcStorage`; the default is
 * `localStorage`. Every access is wrapped: a storage that is missing, full, blocked or corrupt never breaks the editor.
 *
 * Stored values are `{ version, data }` envelopes (`STORAGE_VERSION`) under namespaced keys. The data goes through
 * `normalizeOptions` on the way in (see `presets.ts`), so options written by an older engine are migrated, and the
 * envelope of a newer, unknown version is ignored (and left alone).
 */
import { normalizePresets, presetOf } from '../presets/presets';
import type { Preset, PresetOptions } from '../presets/presets';

/** The storage a host can provide: string values by key, synchronous or not. `get` gives null (or undefined) when there is none. */
export interface PcStorage {
  get(key: string): string | null | undefined | Promise<string | null | undefined>;
  set(key: string, value: string): void | Promise<void>;
}

export const STORAGE_VERSION = 1;
export const SETTINGS_KEY = 'pixelclean:settings';
export const PRESETS_KEY = 'pixelclean:presets';

/** `localStorage` as a `PcStorage`, or null where it is unavailable (private mode, blocked site data, no DOM). */
export function browserStorage(): PcStorage | null {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return null;
    return {
      get: key => storage.getItem(key),
      set: (key, value) => storage.setItem(key, value),
    };
  } catch {
    return null;
  }
}

async function read(storage: PcStorage | null | undefined, key: string): Promise<unknown> {
  if (!storage) return undefined;
  try {
    const text = await storage.get(key);
    if (typeof text !== 'string') return undefined;
    const envelope: unknown = JSON.parse(text);
    if (typeof envelope !== 'object' || envelope === null) return undefined;
    const { version, data } = envelope as { version?: unknown; data?: unknown };
    return version === STORAGE_VERSION ? data : undefined;
  } catch {
    return undefined;
  }
}

async function write(storage: PcStorage | null | undefined, key: string, data: unknown): Promise<boolean> {
  if (!storage) return false;
  try {
    await storage.set(key, JSON.stringify({ version: STORAGE_VERSION, data }));
    return true;
  } catch {
    return false;
  }
}

/** The last settings, or null when there are none (or they are unreadable). */
export async function loadSettings(storage: PcStorage | null | undefined): Promise<PresetOptions | null> {
  const data = await read(storage, SETTINGS_KEY);
  return typeof data === 'object' && data !== null && !Array.isArray(data) ? presetOf(data) : null;
}

export const saveSettings = (storage: PcStorage | null | undefined, settings: PresetOptions): Promise<boolean> => write(storage, SETTINGS_KEY, settings);

export async function loadPresets(storage: PcStorage | null | undefined): Promise<Preset[]> {
  return normalizePresets(await read(storage, PRESETS_KEY));
}

export const savePresets = (storage: PcStorage | null | undefined, presets: readonly Preset[]): Promise<boolean> => write(storage, PRESETS_KEY, presets);
