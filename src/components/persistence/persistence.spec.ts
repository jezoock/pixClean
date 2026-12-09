import { describe, expect, it } from 'vitest';
import { DEFAULT_OPTIONS, normalizeOptions } from '../../engine';
import { addPreset, presetOf } from '../presets/presets';
import { PRESETS_KEY, SETTINGS_KEY, STORAGE_VERSION, browserStorage, loadPresets, loadSettings, savePresets, saveSettings } from './persistence';
import type { PcStorage } from './persistence';

const memory = (initial: Record<string, string> = {}): PcStorage & { data: Record<string, string> } => {
  const data = { ...initial };
  return { data, get: key => data[key] ?? null, set: (key, value) => void (data[key] = value) };
};

const throwing: PcStorage = {
  get() {
    throw new Error('blocked');
  },
  set() {
    throw new Error('quota');
  },
};

describe('persistence', () => {
  it('saves and restores the grid recompute and whole pixels with the settings, and reads older settings without them', async () => {
    const storage = memory();
    const settings = presetOf(normalizeOptions({ grid: { recompute: 'multipass', wholePixels: true, multipass: { extra: 'preserve-ratio', tolerance: 0.9 } } }));
    await saveSettings(storage, settings);
    const loaded = await loadSettings(storage);
    expect(loaded?.grid).toEqual({ recompute: 'multipass', wholePixels: true, multipass: { adapt: 'lines', tolerance: 0.9, maxPasses: 6, extra: 'preserve-ratio' } });
    // Settings written by an older version (no grid group).
    const old = memory({ [SETTINGS_KEY]: JSON.stringify({ version: STORAGE_VERSION, data: { version: 6, maxColors: 9 } }) });
    expect(await loadSettings(old)).toMatchObject({ maxColors: 9, grid: DEFAULT_OPTIONS.grid });
  });

  it('saves and loads the settings under a namespaced, versioned key', async () => {
    const storage = memory();
    const settings = presetOf({ ...DEFAULT_OPTIONS, maxColors: 5, metric: 'oklab' });
    expect(await saveSettings(storage, settings)).toBe(true);
    expect(Object.keys(storage.data)).toEqual([SETTINGS_KEY]);
    expect(JSON.parse(storage.data[SETTINGS_KEY]).version).toBe(STORAGE_VERSION);
    expect(await loadSettings(storage)).toEqual(settings);
  });

  it('saves and loads the user presets', async () => {
    const storage = memory();
    const added = addPreset([], 'Mien', normalizeOptions({ maxColors: 7 }));
    const presets = added.ok ? added.presets : [];
    await savePresets(storage, presets);
    expect(Object.keys(storage.data)).toEqual([PRESETS_KEY]);
    expect(await loadPresets(storage)).toEqual(presets);
  });

  it('works with an asynchronous storage', async () => {
    const data: Record<string, string> = {};
    const storage: PcStorage = { get: async key => data[key] ?? null, set: async (key, value) => void (data[key] = value) };
    await saveSettings(storage, presetOf({ maxColors: 3 }));
    expect((await loadSettings(storage))?.maxColors).toBe(3);
  });

  it('migrates old options through normalizeOptions', async () => {
    const storage = memory({
      [SETTINGS_KEY]: JSON.stringify({ version: STORAGE_VERSION, data: { version: 1, maxColors: 12, samplingMode: 'median', paletteOverrides: [{ index: 0, rgb: [1, 2, 3] }] } }),
    });
    const loaded = await loadSettings(storage);
    expect(loaded?.maxColors).toBe(12);
    expect(loaded?.samplingMode).toBe('median');
    expect(loaded?.metric).toBe('redmean');
    expect(loaded?.background.mode).toBe('off');
    expect(JSON.stringify(loaded)).not.toContain('Overrides');
  });

  it('never throws on missing, corrupt, foreign or newer data', async () => {
    expect(await loadSettings(memory())).toBeNull();
    expect(await loadSettings(null)).toBeNull();
    expect(await loadSettings(memory({ [SETTINGS_KEY]: '{not json' }))).toBeNull();
    expect(await loadSettings(memory({ [SETTINGS_KEY]: '42' }))).toBeNull();
    expect(await loadSettings(memory({ [SETTINGS_KEY]: JSON.stringify({ version: STORAGE_VERSION + 1, data: { maxColors: 3 } }) }))).toBeNull();
    expect(await loadSettings(memory({ [SETTINGS_KEY]: JSON.stringify({ version: STORAGE_VERSION, data: [1] }) }))).toBeNull();
    expect(await loadPresets(memory({ [PRESETS_KEY]: JSON.stringify({ version: STORAGE_VERSION, data: 'x' }) }))).toEqual([]);
  });

  it('survives a storage that throws', async () => {
    expect(await loadSettings(throwing)).toBeNull();
    expect(await loadPresets(throwing)).toEqual([]);
    expect(await saveSettings(throwing, presetOf({}))).toBe(false);
    expect(await savePresets(throwing, [])).toBe(false);
    expect(await saveSettings(null, presetOf({}))).toBe(false);
  });

  it('browserStorage is null without localStorage, and wraps it when present', () => {
    expect(browserStorage()).toBeNull();
    const store: Record<string, string> = {};
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v) };
    try {
      const storage = browserStorage()!;
      void storage.set('a', 'b');
      expect(storage.get('a')).toBe('b');
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});
