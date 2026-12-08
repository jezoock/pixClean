import type { EngineOptions, PaletteEntry, PixelBuffer, ProcessResult } from '../../engine';
import type { WorkerLike } from '../../worker/client';

/**
 * The public API of `<pc-editor>` as a filter plugin: the types of its props, events and methods. They are exported by the
 * package entry (`import type { PcApplyDetail } from 'pixelclean'`). See docs/integration.md.
 */

/**
 * An image the host gives to the editor (`image` prop, `setImage()`), normalized to a `PixelBuffer` (RGBA, not
 * premultiplied):
 * - a `PixelBuffer` or an `ImageData` (`{ width, height, data }`, copied);
 * - an `HTMLImageElement`, `HTMLCanvasElement`, `ImageBitmap` or `OffscreenCanvas` (drawn on a canvas; an image of
 *   another origin must be served with CORS, or the canvas is tainted and the read fails);
 * - a `Blob` / `File` (decoded), or a URL (`string` or `URL`: fetched, then decoded; `data:`, `blob:`, `http(s):`, or
 *   the asset protocol of Tauri).
 */
export type PcImageInput = PixelBuffer | ImageData | HTMLImageElement | HTMLCanvasElement | ImageBitmap | OffscreenCanvas | Blob | string | URL;

/** `standalone`: the demo app (import, test sprite, PNG download). `plugin`: inside a host (Appliquer / Annuler). */
export type PcEditorMode = 'standalone' | 'plugin';

/** Builds the engine worker: the `workerFactory` prop. Any object with `postMessage`, `terminate`, `onmessage` and `onerror`. */
export type PcWorkerFactory = () => WorkerLike | Worker;

/** Detail of `pcResult`: a new result of the engine (debounced), with the rendered image. */
export interface PcResultDetail {
  /** The full result of the engine (grid size, indices, palette with counts, output mapping…). */
  result: ProcessResult;
  /** The cleaned image, RGBA: `result.image` (`result.output.width` x `result.output.height`). */
  image: PixelBuffer;
  /** The options that produced it. */
  options: EngineOptions;
}

/** Detail of `pcApply`, the final result the host takes back. */
export interface PcApplyDetail {
  /** The cleaned image, RGBA, at output resolution (1 px per logical pixel in the default `grid` output mode). */
  image: PixelBuffer;
  /** One entry per logical pixel (`width` x `height` below), row-major: -1 for transparent, else an index in `palette`. */
  indices: Int16Array;
  /** Size of `indices`: the logical grid. */
  width: number;
  height: number;
  /** The palette of the result: a host colour keeps its `id` (the `id` of the `hostPalette` entry) and `source: 'host'`. */
  palette: PaletteEntry[];
  /** The options, to store and give back later in the `options` prop. */
  options: EngineOptions;
  /** The full result of the engine. */
  result: ProcessResult;
}

/** Where an error comes from: reading an image, or the engine. */
export type PcErrorKind = 'image' | 'engine';

/** Detail of `pcError`. The editor also shows the message (a toast). */
export interface PcErrorDetail {
  kind: PcErrorKind;
  /** The message shown to the user (French). */
  message: string;
  /** The original error. */
  error?: unknown;
}
