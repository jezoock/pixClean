import type { EngineOptions } from '../../engine';
import { normalizeOptions } from '../../engine';

/** The first image file of a list of files (a file input, a drop, a paste), or undefined. */
export function firstImageFile(files: ArrayLike<File> | null | undefined): File | undefined {
  if (!files) return undefined;
  for (let i = 0; i < files.length; i++) if (files[i].type.startsWith('image/')) return files[i];
  return undefined;
}

/** Whether a drag carries files (so that the editor accepts the drop; other drags, text or links, are left alone). */
export function dragHasFiles(types: ArrayLike<string> | null | undefined): boolean {
  return !!types && Array.from(types).includes('Files');
}

/**
 * The options for a new image: the palette edits and legacy overrides belong to the previous image's colours, so they are
 * dropped; everything else (grid settings, colour budget, palette source and host colours) is kept.
 */
export function optionsForNewImage(options: EngineOptions): EngineOptions {
  return normalizeOptions({ ...options, palette: { ...options.palette, edits: [], legacyOverrides: [] } });
}
