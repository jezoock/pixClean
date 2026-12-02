import { encodePngIndexed, encodePngRgba, formatPalette } from '../../engine';
import type { PaletteFormat, ProcessResult } from '../../engine';

export type PngMode = 'indexed' | 'rgba';

export const PNG_MODES: readonly PngMode[] = ['indexed', 'rgba'];
export const PALETTE_FORMATS: readonly PaletteFormat[] = ['gpl', 'hex', 'pal'];

export const SCALE_LIMITS = Object.freeze({ min: 1, max: 32 });

export interface ExportSettings {
  /** Integer nearest-neighbour upscale of the PNG. */
  scale: number;
  png: PngMode;
}

export const DEFAULT_EXPORT_SETTINGS: Readonly<ExportSettings> = Object.freeze({ scale: 1, png: 'indexed' });

/** Clamps a scale to an integer in `SCALE_LIMITS` (the PNG encoders only take whole factors). */
export function normalizeScale(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_EXPORT_SETTINGS.scale;
  return Math.min(SCALE_LIMITS.max, Math.max(SCALE_LIMITS.min, Math.round(n)));
}

/** What an export produces: the file the host may intercept (`pcExport`) or the standalone demo downloads. */
export type ExportKind = 'png' | PaletteFormat;

export interface ExportFile {
  kind: ExportKind;
  filename: string;
  mime: string;
  /** PNG bytes, or the text of a palette file. */
  data: Uint8Array | string;
  blob: Blob;
}

const MIME: Record<ExportKind, string> = {
  png: 'image/png',
  gpl: 'text/plain',
  hex: 'text/plain',
  pal: 'text/plain',
};

/** The bytes of the PNG of `result`: indexed on the palette (transparent cells included) or RGBA, scaled. */
export function encodeResultPng(result: ProcessResult, settings: ExportSettings): Uint8Array {
  const scale = normalizeScale(settings.scale);
  if (settings.png === 'rgba') return encodePngRgba(result.image, { scale });
  return encodePngIndexed(
    result.gridWidth,
    result.gridHeight,
    result.indices,
    result.palette.map(entry => entry.rgb),
    { scale },
  );
}

/** The text of a palette file with the colours of `result` (the palette as edited, in the palette order). */
export function encodeResultPalette(result: ProcessResult, format: PaletteFormat): string {
  return formatPalette(
    format,
    result.palette.map(entry => entry.rgb),
    { name: 'PixelClean' },
  );
}

/** Builds the export file of `kind` (no DOM but `Blob`). `basename` is the file name without extension. */
export function buildExportFile(result: ProcessResult, kind: ExportKind, settings: ExportSettings, basename = 'pixelclean'): ExportFile {
  const data = kind === 'png' ? encodeResultPng(result, settings) : encodeResultPalette(result, kind);
  const scaled = kind === 'png' && normalizeScale(settings.scale) > 1 ? `@${normalizeScale(settings.scale)}x` : '';
  const filename = `${basename}${scaled}.${kind}`;
  return { kind, filename, mime: MIME[kind], data, blob: new Blob([data as BlobPart], { type: MIME[kind] }) };
}

/** Downloads a file in the browser: a Blob, an object URL and a temporary anchor (the standalone demo's default). */
export function downloadFile(file: ExportFile, doc: Document = document): void {
  const url = URL.createObjectURL(file.blob);
  const anchor = doc.createElement('a');
  anchor.href = url;
  anchor.download = file.filename;
  anchor.hidden = true;
  doc.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // After the click has been handled: revoking at once can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
