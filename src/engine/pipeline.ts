import { detectBackground } from './background';
import { applyCleanup } from './cleanup';
import { getMetric } from './color-metric';
import { applyDespeckle } from './despeckle';
import { normalizeOptions } from './options';
import { finalizePalette, resolvePalette } from './palette';
import { sampleCell } from './sampling';
import type { EngineOptionsInput, PixelBuffer, ProcessContext, ProcessResult } from './types';

/**
 * Run the full clean-up: grid sampling, palette resolution (quantisation or host palette, user edits),
 * optional background removal, optional despeckle, optional cleanup (pixel-perfect lines), palette ordering by frequency. Pure and deterministic; `source` is not mutated.
 * `context.previousPalette` only carries ids of unedited entries over; it never changes colours.
 */
export function processPixelArt(source: PixelBuffer, optionsInput?: EngineOptionsInput, context: ProcessContext = {}): ProcessResult {
  const options = normalizeOptions(optionsInput);
  const metric = getMetric(options.metric);
  const size = options.pixelSize;
  const gridWidth = Math.max(1, Math.floor((source.width - options.offsetX) / size));
  const gridHeight = Math.max(1, Math.floor((source.height - options.offsetY) / size));

  const sampled = new Uint8ClampedArray(gridWidth * gridHeight * 4);

  for (let gy = 0; gy < gridHeight; gy++) {
    for (let gx = 0; gx < gridWidth; gx++) {
      const [r, g, b, a] = sampleCell(
        source.data,
        source.width,
        source.height,
        options.offsetX + gx * size,
        options.offsetY + gy * size,
        size,
        options.samplingMode,
        options.alphaThreshold,
      );
      const outIdx = (gy * gridWidth + gx) * 4;
      sampled[outIdx] = r;
      sampled[outIdx + 1] = g;
      sampled[outIdx + 2] = b;
      sampled[outIdx + 3] = a;
    }
  }

  // Background cells become transparent here, so quantisation never sees them (they do not use up `maxColors`).
  const background = detectBackground(sampled, gridWidth, gridHeight, options.background, options);
  if (background.count > 0) {
    for (let i = 0; i < background.mask.length; i++) {
      if (background.mask[i] !== 0) sampled.fill(0, i * 4, i * 4 + 4);
    }
  }

  const { slots, assignments, unmatchedEdits } = resolvePalette(sampled, options, metric);
  const despeckled = options.despeckle ? applyDespeckle(assignments, gridWidth, gridHeight) : assignments;
  const slotIndices = applyCleanup(despeckled, gridWidth, gridHeight, options.cleanup);
  const { palette, indices } = finalizePalette(slots, slotIndices, options, context?.previousPalette, metric);

  const outData = new Uint8ClampedArray(gridWidth * gridHeight * 4);
  for (let i = 0; i < indices.length; i++) {
    if (indices[i] < 0) continue;
    const [r, g, b] = palette[indices[i]].rgb;
    const p = i * 4;
    outData[p] = r;
    outData[p + 1] = g;
    outData[p + 2] = b;
    outData[p + 3] = 255;
  }

  return {
    gridWidth,
    gridHeight,
    indices,
    image: { width: gridWidth, height: gridHeight, data: outData },
    palette,
    background,
    unmatchedEdits,
  };
}
