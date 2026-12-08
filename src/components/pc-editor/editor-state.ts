import { normalizeOptions } from '../../engine';
import type { EngineOptions, EngineOptionsInput, GridParams, ProcessResult } from '../../engine';
import { createPaletteSettings, hostColorsFromInput } from '../pc-palette/palette-model';
import type { HostPaletteInput } from '../pc-palette/palette-model';
import type { PcApplyDetail, PcResultDetail } from './editor-api';

/**
 * The options the editor starts from (and goes back to on `reset()`): the `options` the host gives, with the colours of
 * its `hostPalette`. Without `options.palette`, the host palette is the source of the palette (`source: 'host'`), as in
 * the standalone editor; with it (options stored from an earlier `pcApply`), its source and edits are kept and only the
 * host colours are taken from `hostPalette`.
 */
export function initialOptions(input: EngineOptionsInput | null | undefined, hostPalette: readonly HostPaletteInput[] | null | undefined): EngineOptions {
  const base = normalizeOptions(input ?? {});
  if (!input?.palette) return normalizeOptions({ ...base, palette: createPaletteSettings(hostPalette).palette });
  const hostColors = hostColorsFromInput(hostPalette);
  if (hostColors.length === 0) return base;
  return normalizeOptions({ ...base, palette: { ...base.palette, hostColors } });
}

/** The grid the host gives in `options` (`pixelSize`, with its offsets), applied as is to the next image instead of a detection. */
export function gridOfInput(input: EngineOptionsInput | null | undefined): GridParams | undefined {
  if (!input || input.pixelSize === undefined) return undefined;
  const { pixelSize, offsetX, offsetY } = normalizeOptions({ pixelSize: input.pixelSize, offsetX: input.offsetX, offsetY: input.offsetY });
  return { pixelSize, offsetX, offsetY };
}

/** Whether two option sets are the same once normalized: a host that echoes `pcChange` back to `options` changes nothing. */
export function sameOptions(a: EngineOptionsInput | EngineOptions, b: EngineOptionsInput | EngineOptions): boolean {
  return JSON.stringify(normalizeOptions(a)) === JSON.stringify(normalizeOptions(b));
}

export function resultDetail(result: ProcessResult, options: EngineOptions): PcResultDetail {
  return { result, image: result.image, options };
}

export function applyDetail(result: ProcessResult, options: EngineOptions): PcApplyDetail {
  return {
    image: result.image,
    indices: result.indices,
    width: result.gridWidth,
    height: result.gridHeight,
    palette: result.palette,
    options,
    result,
  };
}
