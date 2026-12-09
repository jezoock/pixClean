import { describe, expect, it } from 'vitest';
import { processPixelArt } from '../../engine';
import type { EngineOptions, PaletteEntry, PixelBuffer, ProcessResult } from '../../engine';
import { fromRows } from '../../engine/test-helpers';
import { getTranslator } from '../../i18n';
import {
  addColor,
  createPaletteSettings,
  describeSwatch,
  entryForPick,
  formatPercent,
  hostColorsFromInput,
  PaletteImportError,
  importPaletteFile,
  indexOfEntry,
  keepSelection,
  mergeEntries,
  parseHexColor,
  pendingEditCount,
  rangeMax,
  recolor,
  removeEntry,
  resetEntry,
  retiredColors,
  setLocked,
  swatchName,
  swatchUsage,
  swatchesOf,
  withHostColors,
  withLimitHostColors,
  withMaxColors,
  withSource,
  withoutEdits,
} from './palette-model';
import type { PaletteSettings } from './palette-model';

const fr = getTranslator('fr');
const en = getTranslator('en');

const RED = [220, 30, 30] as const;
const GREEN = [30, 200, 60] as const;
const BLUE = [40, 60, 220] as const;

// 6 x 2 logical pixels: 6 red, 4 green, 2 blue.
const IMAGE: PixelBuffer = fromRows(['rrrrrr', 'ggggbb'], { r: [...RED], g: [...GREEN], b: [...BLUE] });

const run = (settings: PaletteSettings, previous?: ProcessResult): ProcessResult =>
  processPixelArt(IMAGE, { pixelSize: 1, ...settings } as Partial<EngineOptions>, previous ? { previousPalette: previous.palette } : undefined);

const byHex = (result: ProcessResult, hex: string): PaletteEntry => {
  const entry = result.palette.find(e => e.hex.toUpperCase() === hex);
  if (!entry) throw new Error(`no ${hex} in ${result.palette.map(e => e.hex).join(',')}`);
  return entry;
};

describe('parseHexColor', () => {
  it('reads #rrggbb, rrggbb and the #rgb shorthand, in any case, around spaces', () => {
    expect(parseHexColor('#FF8000')).toEqual([255, 128, 0]);
    expect(parseHexColor(' ff8000 ')).toEqual([255, 128, 0]);
    expect(parseHexColor('#f80')).toEqual([255, 136, 0]);
    expect(parseHexColor('F80')).toEqual([255, 136, 0]);
  });
  it('rejects anything else', () => {
    for (const bad of ['', '#', '#ff80', '#ff80001', 'rouge', '#gg0000', '12 34 56']) expect(parseHexColor(bad)).toBeNull();
  });
});

describe('hostColorsFromInput', () => {
  it('takes hex strings, rgb arrays and objects, and names the colours by their position in the host list', () => {
    expect(hostColorsFromInput(['#ff0000', [0, 255, 0], { rgb: [0, 0, 255], name: 'Bleu' }, { id: 'sky', hex: '#00ffff' }])).toEqual([
      { id: 'host-0', rgb: [255, 0, 0] },
      { id: 'host-1', rgb: [0, 255, 0] },
      { id: 'host-2', rgb: [0, 0, 255] },
      { id: 'sky', rgb: [0, 255, 255] },
    ]);
  });
  it('drops what is not a colour but keeps the position of the others', () => {
    const colors = hostColorsFromInput(['nope', '#000', 42 as never, null as never, [1, 2] as never, { rgb: 'zzz' }, '#fff']);
    expect(colors).toEqual([
      { id: 'host-1', rgb: [0, 0, 0] },
      { id: 'host-6', rgb: [255, 255, 255] },
    ]);
  });
  it('gives nothing for a missing or invalid palette', () => {
    expect(hostColorsFromInput(undefined)).toEqual([]);
    expect(hostColorsFromInput('#fff' as never)).toEqual([]);
  });
});

describe('formatPercent', () => {
  it('uses a decimal comma, a no-break space, and one decimal below 10 %', () => {
    expect(formatPercent(1, 8, fr)).toBe('13\u00a0%');
    expect(formatPercent(1, 20, fr)).toBe('5,0\u00a0%');
    expect(formatPercent(1, 3, fr)).toBe('33\u00a0%');
    expect(formatPercent(1, 1, fr)).toBe('100\u00a0%');
  });
  it('handles empty and tiny shares', () => {
    expect(formatPercent(0, 10, fr)).toBe('0\u00a0%');
    expect(formatPercent(5, 0, fr)).toBe('0\u00a0%');
    expect(formatPercent(1, 10000, fr)).toBe('< 0,1\u00a0%');
  });
  it('follows the language', () => {
    expect(formatPercent(1, 8, en)).toBe('13%');
    expect(formatPercent(1, 20, en)).toBe('5.0%');
    expect(formatPercent(1, 10000, en)).toBe('< 0.1%');
  });
});

describe('rangeMax', () => {
  it('offers 64 colours, more when the budget is already higher, never more than the engine accepts', () => {
    expect(rangeMax(16)).toBe(64);
    expect(rangeMax(100)).toBe(100);
    expect(rangeMax(9999)).toBe(256);
  });
});

describe('settings', () => {
  it('start with the automatic palette, or with the host palette when there is one', () => {
    expect(createPaletteSettings().palette.source).toBe('auto');
    const host = createPaletteSettings(['#f00', '#0f0']);
    expect(host.palette.source).toBe('host');
    expect(host.palette.hostColors).toHaveLength(2);
  });

  it('switch source only to a host palette that exists', () => {
    const none = createPaletteSettings();
    expect(withSource(none, 'host')).toBe(none);
    const host = createPaletteSettings(['#f00']);
    expect(withSource(host, 'auto').palette.source).toBe('auto');
    expect(withSource(withSource(host, 'auto'), 'seeded').palette.source).toBe('seeded');
  });

  it('replace the host colours, drop the edits that belonged to the old palette, and adopt the host source', () => {
    let s = createPaletteSettings();
    s = recolor(s, { id: 'c1', baseRgb: [1, 2, 3] } as PaletteEntry, [9, 9, 9]);
    expect(s.palette.edits).toHaveLength(1);
    s = withHostColors(s, [{ rgb: [1, 1, 1] }]);
    expect(s.palette).toMatchObject({ source: 'host', edits: [], hostColors: [{ id: 'host-0', rgb: [1, 1, 1] }] });
    expect(withHostColors(s, []).palette.source).toBe('auto');
    expect(withHostColors(withSource(s, 'seeded'), [{ rgb: [2, 2, 2] }], false).palette.source).toBe('seeded');
  });

  it('clamp the colour count and keep it an integer', () => {
    const s = createPaletteSettings();
    expect(withMaxColors(s, 8).maxColors).toBe(8);
    expect(withMaxColors(s, 0).maxColors).toBe(1);
    expect(withMaxColors(s, 9999).maxColors).toBe(256);
    expect(withMaxColors(s, 7.6).maxColors).toBe(8);
    expect(withLimitHostColors(createPaletteSettings(['#f00']), true).palette.limitHostColors).toBe(true);
  });

  it('can forget every edit', () => {
    const s = setLocked(createPaletteSettings(), { id: 'c1', baseRgb: [1, 2, 3] } as PaletteEntry, true);
    expect(withoutEdits(s).palette.edits).toEqual([]);
  });
});

describe('swatches', () => {
  it('list the entries with their usage, in the order of the result', () => {
    const settings = withMaxColors(createPaletteSettings(), 3);
    const swatches = swatchesOf(run(settings), settings, fr);
    expect(swatches.map(s => s.count)).toEqual([6, 4, 2]);
    expect(swatches.map(s => s.percent)).toEqual(['50\u00a0%', '33\u00a0%', '17\u00a0%']);
    expect(swatches.map(s => s.weight)).toEqual([1, 4 / 6, 2 / 6]);
    expect(swatches.every(s => !s.locked && !s.edited && !s.added && !s.resettable)).toBe(true);
    expect(swatches.every(s => s.deletable)).toBe(true);
  });

  it('show the lock, the recolouring and the added colour, and offer the reset of an edited entry only', () => {
    let settings = withMaxColors(createPaletteSettings(), 3);
    let result = run(settings);
    settings = setLocked(settings, byHex(result, '#DC1E1E'), true);
    settings = recolor(settings, byHex(result, '#1EC83C'), [255, 255, 0]);
    result = run(settings, result);
    const added = addColor(settings, [10, 20, 30]);
    settings = added.settings;
    result = run(settings, result);
    const swatches = swatchesOf(result, settings, fr);
    const red = swatches.find(s => s.hex === '#DC1E1E')!;
    const yellow = swatches.find(s => s.hex === '#FFFF00')!;
    const extra = swatches.find(s => s.id === added.id)!;
    expect(red).toMatchObject({ locked: true, edited: false, resettable: true });
    expect(yellow).toMatchObject({ locked: false, edited: true, resettable: true });
    expect(extra).toMatchObject({ added: true, locked: false, count: 0, resettable: false });
    expect(swatchName(red, fr)).toBe('#DC1E1E, verrouillée');
    expect(swatchUsage(red, fr)).toBe('6 pixels, 50\u00a0%');
    expect(describeSwatch(red, fr)).toBe('#DC1E1E, 6 pixels, 50\u00a0%, verrouillée');
    expect(describeSwatch(yellow, fr)).toContain('modifiée');
    expect(describeSwatch(extra, fr)).toBe('#0A141E, 0 pixel, 0\u00a0%, ajoutée');
    expect(describeSwatch(red, en)).toBe('#DC1E1E, 6 pixels, 50\u00a0%, locked');
  });

  it('cannot delete the last colour', () => {
    const settings = withMaxColors(createPaletteSettings(), 1);
    const [only, ...rest] = swatchesOf(run(settings), settings, fr);
    expect(rest).toHaveLength(0);
    expect(only.deletable).toBe(false);
  });

  it('are empty without a result', () => {
    expect(swatchesOf(undefined, createPaletteSettings(), fr)).toEqual([]);
  });
});

describe('edits', () => {
  it('recolouring changes the output colour, resetting gives the computed one back', () => {
    let settings = withMaxColors(createPaletteSettings(), 3);
    let result = run(settings);
    const green = byHex(result, '#1EC83C');
    settings = recolor(settings, green, [1, 2, 3]);
    result = run(settings, result);
    expect(result.palette.find(e => e.id === green.id)).toMatchObject({ hex: '#010203', edited: true, count: 4 });
    settings = resetEntry(settings, green.id);
    result = run(settings, result);
    expect(result.palette.find(e => e.id === green.id)).toMatchObject({ hex: '#1EC83C', edited: false });
  });

  it('deleting sends the cells to the nearest colour and lists the colour as retired, until it is restored', () => {
    let settings = withMaxColors(createPaletteSettings(), 3);
    let result = run(settings);
    const blue = byHex(result, '#283CDC');
    settings = removeEntry(settings, blue);
    result = run(settings, result);
    expect(result.palette).toHaveLength(2);
    expect(result.palette.reduce((n, e) => n + e.count, 0)).toBe(12);
    expect(retiredColors(result, settings)).toEqual([{ id: blue.id, rgb: [40, 60, 220], hex: '#283CDC', kind: 'deleted' }]);
    settings = resetEntry(settings, blue.id);
    result = run(settings, result);
    expect(result.palette).toHaveLength(3);
    expect(retiredColors(result, settings)).toEqual([]);
  });

  it('merging moves the cells of one colour into another and lists it as merged into it', () => {
    let settings = withMaxColors(createPaletteSettings(), 3);
    let result = run(settings);
    const green = byHex(result, '#1EC83C');
    const red = byHex(result, '#DC1E1E');
    settings = mergeEntries(settings, green, red);
    result = run(settings, result);
    expect(result.palette.find(e => e.id === red.id)?.count).toBe(10);
    expect(result.palette.some(e => e.id === green.id)).toBe(false);
    expect(retiredColors(result, settings)).toEqual([{ id: green.id, rgb: [30, 200, 60], hex: '#1EC83C', kind: 'merged', into: { id: red.id, hex: '#DC1E1E' } }]);
  });

  it('adding a colour raises the budget by one so the other colours keep their place', () => {
    const settings = withMaxColors(createPaletteSettings(), 3);
    const { settings: next, id } = addColor(settings, [255, 0, 255]);
    expect(next.maxColors).toBe(4);
    const result = run(next);
    expect(result.palette).toHaveLength(4);
    expect(result.palette.find(e => e.id === id)).toMatchObject({ hex: '#FF00FF', source: 'added', count: 0 });
    // Deleting an added colour removes it, and its edit, and gives its place in the budget back.
    const back = removeEntry(
      next,
      result.palette.find(e => e.id === id)!,
    );
    expect(back.palette.edits).toEqual([]);
    expect(back.maxColors).toBe(3);
    expect(run(back).palette).toHaveLength(3);
    expect(addColor(withMaxColors(settings, 256), [0, 0, 0]).settings.maxColors).toBe(256);
  });

  it('count the edits whose colour is not in the image', () => {
    let settings = withMaxColors(createPaletteSettings(), 3);
    const result = run(settings);
    const blue = byHex(result, '#283CDC');
    settings = recolor(settings, blue, [1, 1, 1]);
    expect(pendingEditCount(run(settings, result), settings)).toBe(0);
    // The same edit on an image without blue.
    const other = processPixelArt(fromRows(['rg'], { r: [...RED], g: [...GREEN] }), { pixelSize: 1, ...settings });
    expect(pendingEditCount(other, settings)).toBe(1);
  });
});

describe('selection and the eyedropper', () => {
  const palette = (): PaletteEntry[] => {
    const settings = withMaxColors(createPaletteSettings(), 3);
    return run(settings).palette;
  };

  it('finds the entry of a pixel of the result by its palette index', () => {
    const entries = palette();
    expect(entryForPick(entries, { rgb: [0, 0, 0], alpha: 255, paletteIndex: entries[1].index })).toBe(entries[1]);
    expect(entryForPick(entries, { rgb: [0, 0, 0], alpha: 255, paletteIndex: 99 })).toBeNull();
  });

  it('finds the entry nearest in colour for a pixel of the source, and none for a transparent one', () => {
    const entries = palette();
    const nearGreen = entryForPick(entries, { rgb: [40, 190, 70], alpha: 255 });
    expect(nearGreen?.hex.toUpperCase()).toBe('#1EC83C');
    expect(entryForPick(entries, { rgb: [40, 190, 70], alpha: 0 })).toBeNull();
    expect(entryForPick([], { rgb: [1, 2, 3], alpha: 255 })).toBeNull();
  });

  it('maps an entry id to its index in the result (for the highlight of the viewport)', () => {
    const settings = withMaxColors(createPaletteSettings(), 3);
    const result = run(settings);
    expect(indexOfEntry(result, result.palette[2].id)).toBe(result.palette[2].index);
    expect(indexOfEntry(result, 'nope')).toBeNull();
    expect(indexOfEntry(result, null)).toBeNull();
    expect(indexOfEntry(undefined, 'c1')).toBeNull();
  });

  it('keeps a selection only while its entry exists', () => {
    const entries = palette();
    expect(keepSelection(entries, entries[0].id)).toBe(entries[0].id);
    expect(keepSelection(entries, 'gone')).toBeNull();
    expect(keepSelection(entries, null)).toBeNull();
  });
});

describe('host palette', () => {
  const HOST = ['#dc1e1e', '#1ec83c', '#283cdc', '#ffffff', '#000000'];

  it('is used as is: only the host colours that the image uses appear, with the host ids', () => {
    const settings = createPaletteSettings(HOST);
    const result = run(settings);
    expect(result.palette.map(e => e.id).sort()).toEqual(['host-0', 'host-1', 'host-2']);
    expect(swatchesOf(result, settings, fr).every(s => s.host)).toBe(true);
  });

  it('can be limited to the colour count', () => {
    const settings = withMaxColors(withLimitHostColors(createPaletteSettings(HOST), true), 2);
    expect(run(settings).palette).toHaveLength(2);
  });
});

describe('importPaletteFile', () => {
  const base = createPaletteSettings();

  it('reads .hex, .gpl and .pal files and makes them the host palette', () => {
    const hex = importPaletteFile(base, 'sprite.HEX', 'ff0000\n00ff00\n');
    expect(hex.count).toBe(2);
    expect(hex.settings.palette).toMatchObject({
      source: 'host',
      hostColors: [
        { id: 'host-0', rgb: [255, 0, 0] },
        { id: 'host-1', rgb: [0, 255, 0] },
      ],
    });
    const gpl = importPaletteFile(base, 'a.gpl', 'GIMP Palette\nName: T\n#\n255 0 0\tRouge\n0 0 255\n');
    expect(gpl.count).toBe(2);
    const pal = importPaletteFile(base, 'a.pal', 'JASC-PAL\r\n0100\r\n1\r\n1 2 3\r\n');
    expect(pal.settings.palette.hostColors[0].rgb).toEqual([1, 2, 3]);
  });

  it('refuses an unknown extension, a malformed file and an empty one, with the code of the reason', () => {
    const refusal = (name: string, text: string) => {
      try {
        importPaletteFile(base, name, text);
      } catch (error) {
        expect(error).toBeInstanceOf(PaletteImportError);
        const { code, fileName, format } = error as PaletteImportError;
        return { code, fileName, format };
      }
      throw new Error('accepted');
    };
    expect(refusal('a.png', '')).toEqual({ code: 'unsupported', fileName: 'a.png', format: undefined });
    expect(refusal('a.gpl', 'not a palette')).toEqual({ code: 'invalid', fileName: 'a.gpl', format: 'gpl' });
    expect(refusal('a.pal', 'JASC-PAL\n0100\nx\n')).toMatchObject({ code: 'invalid', format: 'pal' });
    expect(refusal('a.hex', 'just words\n')).toMatchObject({ code: 'empty', format: 'hex' });
  });

  it('keeps the first 256 colours of a longer palette and says so', () => {
    const text = Array.from({ length: 300 }, (_, i) => i.toString(16).padStart(6, '0')).join('\n');
    const imported = importPaletteFile(base, 'big.hex', text);
    expect(imported.count).toBe(256);
    expect(imported.truncated).toBe(true);
    expect(importPaletteFile(base, 'small.hex', '000000').truncated).toBe(false);
  });
});
