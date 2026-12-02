import { rgbToHex } from './color';
import { applyDespeckle } from './despeckle';
import { normalizeOptions } from './options';
import { quantizeKMeans } from './quantize';
import { sampleCell } from './sampling';
import type { EngineOptionsInput, PaletteEntry, PixelBuffer, ProcessResult } from './types';

/**
 * Run the full clean-up: grid sampling, palette quantisation, optional despeckle,
 * palette ordering by frequency. Pure and deterministic; `source` is not mutated.
 */
export function processPixelArt(source: PixelBuffer, optionsInput?: EngineOptionsInput): ProcessResult {
  const options = normalizeOptions(optionsInput);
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

  const { centroids, assignments } = quantizeKMeans(sampled, options.maxColors);
  const finalIndices = options.despeckle ? applyDespeckle(assignments, gridWidth, gridHeight) : assignments;

  // Count pixels per palette entry
  const counts = new Int32Array(centroids.length);
  for (let i = 0; i < finalIndices.length; i++) {
    const ci = finalIndices[i];
    if (ci >= 0) counts[ci]++;
  }

  // Sort palette by frequency descending, keeping stable mapping
  const order = centroids
    .map((_, idx) => idx)
    .filter(idx => counts[idx] > 0)
    .sort((a, b) => counts[b] - counts[a]);

  const remap = new Int16Array(centroids.length).fill(-1);
  order.forEach((oldIdx, newIdx) => {
    remap[oldIdx] = newIdx;
  });

  const overrides = new Map(options.paletteOverrides.map(o => [o.index, o.rgb]));
  const palette: PaletteEntry[] = order.map((oldIdx, newIdx) => {
    const rgb = overrides.get(newIdx) ?? centroids[oldIdx];
    return {
      index: newIdx,
      rgb,
      hex: rgbToHex(rgb[0], rgb[1], rgb[2]),
      count: counts[oldIdx],
    };
  });

  const remappedIndices = new Int16Array(finalIndices.length);
  const outData = new Uint8ClampedArray(gridWidth * gridHeight * 4);

  for (let i = 0; i < finalIndices.length; i++) {
    const oldCi = finalIndices[i];
    if (oldCi < 0 || remap[oldCi] < 0) {
      remappedIndices[i] = -1;
      continue;
    }
    const newCi = remap[oldCi];
    remappedIndices[i] = newCi;
    const [r, g, b] = palette[newCi].rgb;
    const p = i * 4;
    outData[p] = r;
    outData[p + 1] = g;
    outData[p + 2] = b;
    outData[p + 3] = 255;
  }

  return {
    gridWidth,
    gridHeight,
    indices: remappedIndices,
    image: { width: gridWidth, height: gridHeight, data: outData },
    palette,
  };
}
