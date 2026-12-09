import { detectBackground } from './background';
import { applyCleanup } from './cleanup';
import { getMetric } from './color-metric';
import { applyDespeckle } from './despeckle';
import { refineGrid, uniformBounds } from './multipass';
import { normalizeOptions } from './options';
import { finalizePalette, resolvePalette } from './palette';
import { planOutput, renderOutput } from './render';
import { sampleCell, sampleRect } from './sampling';
import type { EngineOptions, GridGeometry, EngineOptionsInput, PixelBuffer, ProcessContext, ProcessResult } from './types';

interface SampledGrid {
  gridWidth: number;
  gridHeight: number;
  /** RGBA per cell, row-major. */
  sampled: Uint8ClampedArray;
  geometry: GridGeometry;
}

/** The uniform grid: every cell is `pixelSize` x `pixelSize` from the offsets (the sampler's rounding). */
function sampleUniform(source: PixelBuffer, options: EngineOptions, gridWidth: number, gridHeight: number): SampledGrid {
  const size = options.pixelSize;
  const sampled = new Uint8ClampedArray(gridWidth * gridHeight * 4);
  for (let gy = 0; gy < gridHeight; gy++) {
    for (let gx = 0; gx < gridWidth; gx++) {
      const rgba = sampleCell(
        source.data,
        source.width,
        source.height,
        options.offsetX + gx * size,
        options.offsetY + gy * size,
        size,
        options.samplingMode,
        options.alphaThreshold,
      );
      sampled.set(rgba, (gy * gridWidth + gx) * 4);
    }
  }
  const geometry: GridGeometry = {
    kind: 'uniform',
    xs: uniformBounds(gridWidth, options.offsetX, size, source.width),
    ys: uniformBounds(gridHeight, options.offsetY, size, source.height),
    cells: null,
    insertedColumns: [],
    insertedRows: [],
    passes: 0,
    uncleanCells: null,
  };
  return { gridWidth, gridHeight, sampled, geometry };
}

/** The multi-pass grid: refined cells are sampled over their source rectangles, duplicates copy their original. */
function sampleMultipass(source: PixelBuffer, options: EngineOptions, uniformWidth: number, uniformHeight: number): SampledGrid {
  const refined = refineGrid(source, options, uniformWidth, uniformHeight, options.grid.multipass, getMetric(options.metric), options.alphaThreshold);
  const { sampleWidth, sampleRects: rects, colMap, rowMap, width, height } = refined;
  const cells = new Uint8ClampedArray(sampleWidth * refined.sampleHeight * 4);
  for (let i = 0, o = 0; o < rects.length; i += 4, o += 4) {
    cells.set(sampleRect(source.data, source.width, source.height, rects[o], rects[o + 1], rects[o + 2], rects[o + 3], options.samplingMode, options.alphaThreshold), i);
  }
  const sampled = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const s = (rowMap[y] * sampleWidth + colMap[x]) * 4;
      sampled.set(cells.subarray(s, s + 4), (y * width + x) * 4);
    }
  }
  return { gridWidth: width, gridHeight: height, sampled, geometry: refined.geometry };
}

/**
 * Run the full clean-up: grid placement (uniform, or multi-pass refinement), sampling, palette resolution
 * (quantisation or host palette, user edits), optional background removal, optional despeckle, optional cleanup
 * (pixel-perfect lines), palette ordering by frequency. Pure and deterministic; `source` is not mutated.
 * `context.previousPalette` only carries ids of unedited entries over; it never changes colours.
 */
export function processPixelArt(source: PixelBuffer, optionsInput?: EngineOptionsInput, context: ProcessContext = {}): ProcessResult {
  const options = normalizeOptions(optionsInput);
  const metric = getMetric(options.metric);
  const size = options.pixelSize;
  const uniformWidth = Math.max(1, Math.floor((source.width - options.offsetX) / size));
  const uniformHeight = Math.max(1, Math.floor((source.height - options.offsetY) / size));
  const { gridWidth, gridHeight, sampled, geometry } =
    options.grid.recompute === 'multipass' ? sampleMultipass(source, options, uniformWidth, uniformHeight) : sampleUniform(source, options, uniformWidth, uniformHeight);

  // Background cells become transparent here, so quantisation never sees them (they do not use up `maxColors`).
  const background = detectBackground(sampled, gridWidth, gridHeight, options.background, geometry.kind === 'uniform' ? options : geometry);
  if (background.count > 0) {
    for (let i = 0; i < background.mask.length; i++) {
      if (background.mask[i] !== 0) sampled.fill(0, i * 4, i * 4 + 4);
    }
  }

  const { slots, assignments, unmatchedEdits } = resolvePalette(sampled, options, metric);
  const despeckled = options.despeckle ? applyDespeckle(assignments, gridWidth, gridHeight) : assignments;
  const slotIndices = applyCleanup(despeckled, gridWidth, gridHeight, options.cleanup);
  const { palette, indices } = finalizePalette(slots, slotIndices, options, context?.previousPalette, metric);

  const grid = { width: gridWidth, height: gridHeight };
  const output = planOutput(options.output, grid, { width: source.width, height: source.height }, { pixelSize: size, offsetX: options.offsetX, offsetY: options.offsetY });
  const image = renderOutput(indices, palette, grid, output, geometry);

  return {
    gridWidth,
    gridHeight,
    grid: geometry,
    indices,
    image,
    output,
    palette,
    background,
    unmatchedEdits,
  };
}
