import type { PixelBuffer, ProcessResult } from '../../engine';

/** The DOM side of the engine buffers: canvases and files in, canvases out. The engine itself never touches the DOM. */

/** Reads a canvas into an engine buffer (RGBA, not premultiplied). */
export function canvasToPixelBuffer(canvas: HTMLCanvasElement | OffscreenCanvas): PixelBuffer {
  const context = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | null;
  if (!context) throw new Error('Canvas 2D indisponible');
  const { width, height } = canvas;
  const image = context.getImageData(0, 0, width, height);
  return { width, height, data: image.data };
}

/** Draws an engine buffer on a new canvas of the same size (1 buffer pixel per canvas pixel). */
export function pixelBufferToCanvas(buffer: PixelBuffer): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = buffer.width;
  canvas.height = buffer.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D indisponible');
  const pixels = new Uint8ClampedArray(buffer.width * buffer.height * 4);
  pixels.set(buffer.data.subarray(0, pixels.length));
  context.putImageData(new ImageData(pixels, buffer.width, buffer.height), 0, 0);
  return canvas;
}

/** Decodes an image file (PNG, WebP, JPEG…) into an engine buffer. Rejects when the file is not an image. */
export async function fileToPixelBuffer(file: Blob): Promise<PixelBuffer> {
  // `premultiplyAlpha: 'none'` and no colour conversion: the colours of the file reach the engine as they are.
  const bitmap = await createImageBitmap(file, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas 2D indisponible');
    context.drawImage(bitmap, 0, 0);
    return canvasToPixelBuffer(canvas);
  } finally {
    bitmap.close();
  }
}

/**
 * The result at grid resolution (one pixel per cell), whatever the output size of the options: the view and the picker work
 * on cells. In `grid` mode that is `result.image` itself; otherwise it is rebuilt from the indices and the palette.
 */
export function gridImageOf(result: Pick<ProcessResult, 'gridWidth' | 'gridHeight' | 'indices' | 'palette' | 'image'>): PixelBuffer {
  const { gridWidth: width, gridHeight: height, image } = result;
  if (image.width === width && image.height === height) return image;
  const colors = new Map<number, [number, number, number]>();
  for (const entry of result.palette) colors.set(entry.index, entry.rgb);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const rgb = colors.get(result.indices[i]);
    if (!rgb) continue;
    data.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  }
  return { width, height, data };
}
