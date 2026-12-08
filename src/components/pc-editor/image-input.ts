import type { PixelBuffer } from '../../engine';
import { canvasToPixelBuffer, fileToPixelBuffer } from '../pc-viewport/pixel-buffer';
import type { PcImageInput } from './editor-api';

/** Whether `value` is a `{ width, height, data }` buffer (a `PixelBuffer` or an `ImageData`) of a consistent size. */
export function isPixelBufferLike(value: unknown): value is PixelBuffer {
  if (!value || typeof value !== 'object') return false;
  const { width, height, data } = value as { width?: unknown; height?: unknown; data?: unknown };
  return (
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    (width as number) > 0 &&
    (height as number) > 0 &&
    (data instanceof Uint8ClampedArray || data instanceof Uint8Array) &&
    data.length >= (width as number) * (height as number) * 4
  );
}

/** A copy of a buffer (the editor keeps its source: the host may reuse its own). */
export function copyPixelBuffer({ width, height, data }: PixelBuffer): PixelBuffer {
  return { width, height, data: new Uint8ClampedArray(data.subarray(0, width * height * 4)) };
}

type Drawable = HTMLImageElement | HTMLCanvasElement | ImageBitmap | OffscreenCanvas;

function isDrawable(value: unknown): value is Drawable {
  return (
    (typeof HTMLImageElement !== 'undefined' && value instanceof HTMLImageElement) ||
    (typeof HTMLCanvasElement !== 'undefined' && value instanceof HTMLCanvasElement) ||
    (typeof ImageBitmap !== 'undefined' && value instanceof ImageBitmap) ||
    (typeof OffscreenCanvas !== 'undefined' && value instanceof OffscreenCanvas)
  );
}

async function drawableToPixelBuffer(image: Drawable): Promise<PixelBuffer> {
  if (typeof HTMLCanvasElement !== 'undefined' && image instanceof HTMLCanvasElement) return canvasToPixelBuffer(image);
  if (typeof OffscreenCanvas !== 'undefined' && image instanceof OffscreenCanvas) return canvasToPixelBuffer(image);
  if (image instanceof HTMLImageElement) {
    // Waits for the image to load (and fails on a broken image).
    if (!image.complete || !image.naturalWidth) await image.decode();
  }
  const width = image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  const height = image instanceof HTMLImageElement ? image.naturalHeight : image.height;
  if (!width || !height) throw new Error('Image vide');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas 2D indisponible');
  context.drawImage(image, 0, 0);
  return canvasToPixelBuffer(canvas);
}

/**
 * Normalizes what a host gives (`PcImageInput`) to an engine buffer, decoded or copied: the editor never keeps a
 * reference to the host's data. Rejects when the input is not a readable image.
 */
export async function toPixelBuffer(input: PcImageInput): Promise<PixelBuffer> {
  if (isPixelBufferLike(input)) return copyPixelBuffer(input);
  if (isDrawable(input)) return drawableToPixelBuffer(input);
  if (typeof Blob !== 'undefined' && input instanceof Blob) return fileToPixelBuffer(input);
  if (typeof input === 'string' || input instanceof URL) {
    const response = await fetch(input);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return fileToPixelBuffer(await response.blob());
  }
  throw new TypeError('Image non prise en charge');
}

/** A short name of the input for the messages: the file name of a `File` or the last segment of a URL. */
export function describeImageInput(input: PcImageInput): string | undefined {
  if (typeof File !== 'undefined' && input instanceof File) return input.name;
  if (typeof input === 'string' || input instanceof URL) {
    const href = String(input);
    if (href.startsWith('data:')) return undefined;
    return decodeURIComponent(href.split(/[?#]/)[0].split('/').pop() || '') || undefined;
  }
  return undefined;
}
