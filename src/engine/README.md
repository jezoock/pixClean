# PixelClean engine

Headless pixel-art clean-up filter: it takes an RGBA image that is _supposed_ to be pixel art (AI-generated, upscaled, blurred, with "mixels"), samples it on a grid, reduces it to a small palette and returns the clean logical-resolution image.

It is meant to run anywhere JavaScript runs: Node, a Web Worker, the main thread, Tauri.

```ts
import { autoDetectGrid, processPixelArt, normalizeOptions, type PixelBuffer } from './engine';

const source: PixelBuffer = { width, height, data }; // data: Uint8ClampedArray, RGBA
const grid = autoDetectGrid(source); // { pixelSize, offsetX, offsetY, pixelSizeX, pixelSizeY, confidence }
const { pixelSize, offsetX, offsetY } = grid.confidence >= 0.5 ? grid : { pixelSize: 1, offsetX: 0, offsetY: 0 };
const result = processPixelArt(source, { pixelSize, offsetX, offsetY, maxColors: 12, despeckle: true });

result.image; // PixelBuffer, gridWidth x gridHeight, 1 px per logical pixel
result.indices; // Int16Array, -1 = transparent, otherwise a palette index
result.palette; // [{ index, rgb, hex, count }], sorted by descending count
```

## API

| Export                                         | Purpose                                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `processPixelArt(source, options?)`            | Full pipeline: sample, quantise, (despeckle), order palette. Options are normalised internally.  |
| `autoDetectGrid(source, options?)`             | Estimates the grid: `GridDetection` (see [Grid detection](#grid-detection)).                     |
| `normalizeOptions(input?)`                     | Fills defaults and clamps every value. Never throws. Idempotent.                                 |
| `DEFAULT_OPTIONS`, `LIMITS`, `OPTIONS_VERSION` | Defaults (frozen), accepted ranges, current options version (`1`).                               |
| `rgbToHex`, `hexToRgb`                         | Colour helpers.                                                                                  |
| Types                                          | `PixelBuffer`, `EngineOptions`, `EngineOptionsInput`, `ProcessResult`, `GridDetection`, `Rgb`... |

Internal modules (`sampling`, `quantize`, `despeckle`, `grid-detect`, `color`, `options`, `pipeline`) are not part of the public API; import from `index.ts` only. Test fixtures (`test-helpers.ts`) are pure buffers, no canvas: `renderGrid` (any scale, fractional or per axis), `gaussianBlur`, `addNoise`, `diagonalGradient`, `randomLogical` and `demoSprite` (a canvas-free port of the demo sprite).

## Grid detection

`autoDetectGrid(source, { minPixelSize?, maxPixelSize? })` (search range: 2 to 64 by default, and at most a third of the image) returns a `GridDetection`, plain JSON:

| Field                       | Meaning                                                                                                    |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `pixelSizeX` / `pixelSizeY` | Source pixels per logical pixel on each axis. Fractional for resized images (e.g. `7.5`), else an integer. |
| `pixelSize`                 | The common period when both axes agree (the usual case), else the geometric mean of the two.               |
| `offsetX` / `offsetY`       | Where the grid starts, in `[0, period)`. Integers when the period is.                                      |
| `confidence`                | 0..1, how well the grid explains the edges of the image.                                                   |

It extends `GridParams`, so it can be spread into the options as before; `processPixelArt` still uses a single `pixelSize` (square cells).

**Confidence.** Pixel art upscaled with or without blur/noise scores about 0.6 to 1; noise, photos and other images that are not pixel art score below 0.3. Below **0.5**, keep `pixelSize: 1`. Images without edges (flat, fully transparent, smooth gradients) or too small to analyse return `{ pixelSize: 1, offsetX: 0, offsetY: 0, pixelSizeX: 1, pixelSizeY: 1, confidence: 0 }`.

**How it works** (details at the top of `grid-detect.ts`):

1. **Edge profiles.** For every column (row) boundary, sum the colour steps between the neighbouring pixels over the whole image, in premultiplied RGBA (the colour of transparent pixels does not matter). Steps below a small dead zone (gradients, mild noise) are ignored, big ones capped (so a sprite's outline on transparency does not outweigh its inside). On pixel art this profile is a comb with a tooth on every grid line.
2. **Period score.** For every candidate period (fractional, dense enough that the grid drifts by at most ~1 px over the image), fold the profile modulo the period and measure, at the best phase, the share of the edges on the grid lines minus the share that random edges would give. A multiple of the true period only catches part of the edges; a divisor pays a larger random share.
3. **Harmonic suppression.** The fundamental is the smallest period whose lines all carry edges: from the best score, go **up** to a near-tie multiple when the best period's extra lines are empty (it was a divisor), then **down** to the smallest divisor whose sub-grids all carry edges and that scores at least as well. No linear bias towards small periods.
4. **Refinement.** Weighted least squares over the edge centroid of every grid line give a sub-pixel period and offset; a period within half a pixel of drift of an integer is snapped to it.
5. **Confidence.** Share of the edge energy (above the noise floor) lying on the detected grid lines, rescaled so that random edges give 0.

X and Y are detected independently, then merged into a square grid when they agree, when one axis has no signal, when one is a multiple of the other that the coarse axis supports (sprites drawn with 2-cell runs), or when a common period explains both about as well.

**Limits.** At least ~4 cells per axis are needed. A blur wider than about half a cell (e.g. 2 px cells blurred by 1 px) erases the grid; such images get a low confidence rather than a wrong confident answer in most cases. JPEG 8x8 block artefacts are not modelled. About 10 to 35 ms for 512x512 in Node.

## Input / output contract

- **Input image**: `PixelBuffer = { width, height, data: Uint8ClampedArray }`, RGBA, 8 bits per channel, row-major, **not premultiplied**, `data.length === width * height * 4`. A DOM `ImageData` satisfies this structurally; you can pass it as is.
- **Output image**: a new `PixelBuffer` at logical resolution (`gridWidth x gridHeight`). Opaque pixels have alpha 255, transparent ones are `0,0,0,0`.
- **Not validated**: the engine trusts the shape of the buffer (no check of `data.length`). Garbage in, garbage out.

## Options

`EngineOptions` is plain JSON (no `Map`, `Set`, class or typed array), versioned with `version: 1`, and safe for `postMessage`, `structuredClone` and `JSON.stringify`.

| Option              | Default  | Range / values                                      |
| ------------------- | -------- | --------------------------------------------------- |
| `version`           | `1`      | always `1`                                          |
| `pixelSize`         | `1`      | 1 to 4096, fractions allowed                        |
| `offsetX`/`offsetY` | `0`      | 0 to 65536 (source pixels)                          |
| `samplingMode`      | `'mode'` | `'mode'`, `'center'`, `'median'`, `'average'`       |
| `maxColors`         | `16`     | integer 1 to 256                                    |
| `alphaThreshold`    | `128`    | integer 0 to 255                                    |
| `despeckle`         | `false`  | boolean                                             |
| `paletteOverrides`  | `[]`     | `{ index, rgb: [r, g, b] }[]`, last entry per index |

`processPixelArt` accepts a partial, even untrusted object (e.g. parsed JSON) and calls `normalizeOptions` itself: unknown, mistyped or non-finite values fall back to the default, out-of-range numbers are clamped.

`paletteOverrides` keeps the **current** semantics: `index` refers to the palette _after_ the frequency sort of this run, so an override can point to a different colour as soon as the image or the other options change. A stable definition is planned for E-4.

## Guarantees

- **Pure**: no I/O, no global state, no mutation of `source` or `options`; every call returns fresh objects.
- **Deterministic**: same pixels and same options always give the same result, bit for bit (no `Math.random`, no time, no dependence on iteration order of host objects).
- **No DOM**: nothing from `DOM`/`WebWorker` libs. This is enforced by `src/engine/tsconfig.json` (`lib: ["ES2022"]`, no ambient types), checked from the test suite (`no-dom.spec.ts`) and by `npx tsc -p src/engine`.
- **Algorithms unchanged** from the pre-refactor engine (K-Means++ with Redmean distance, 3-of-4 despeckle), except grid detection, rewritten in E-2. Behaviour fixes are tracked separately: OKLab, palette (E-3 to E-5).
