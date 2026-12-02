# PixelClean engine

Headless pixel-art clean-up filter: it takes an RGBA image that is _supposed_ to be pixel art (AI-generated, upscaled, blurred, with "mixels"), samples it on a grid, reduces it to a small palette and returns the clean logical-resolution image.

It is meant to run anywhere JavaScript runs: Node, a Web Worker, the main thread, Tauri.

```ts
import { autoDetectGrid, processPixelArt, normalizeOptions, type PixelBuffer } from './engine';

const source: PixelBuffer = { width, height, data }; // data: Uint8ClampedArray, RGBA
const grid = autoDetectGrid(source); // { pixelSize, offsetX, offsetY }
const result = processPixelArt(source, { ...grid, maxColors: 12, despeckle: true });

result.image; // PixelBuffer, gridWidth x gridHeight, 1 px per logical pixel
result.indices; // Int16Array, -1 = transparent, otherwise a palette index
result.palette; // [{ index, rgb, hex, count }], sorted by descending count
```

## API

| Export                                         | Purpose                                                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `processPixelArt(source, options?)`            | Full pipeline: sample, quantise, (despeckle), order palette. Options are normalised internally.   |
| `autoDetectGrid(source)`                       | Estimates `{ pixelSize, offsetX, offsetY }`. _Known to be unreliable; being reworked in E-2._     |
| `normalizeOptions(input?)`                     | Fills defaults and clamps every value. Never throws. Idempotent.                                  |
| `DEFAULT_OPTIONS`, `LIMITS`, `OPTIONS_VERSION` | Defaults (frozen), accepted ranges, current options version (`1`).                                |
| `rgbToHex`, `hexToRgb`                         | Colour helpers.                                                                                   |
| Types                                          | `PixelBuffer`, `EngineOptions`, `EngineOptionsInput`, `ProcessResult`, `PaletteEntry`, `Rgb`, ... |

Internal modules (`sampling`, `quantize`, `despeckle`, `grid-detect`, `color`, `options`, `pipeline`) are not part of the public API; import from `index.ts` only.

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
- **Algorithms unchanged** from the pre-refactor engine (grid detection, K-Means++ with Redmean distance, 3-of-4 despeckle). Behaviour fixes are tracked separately: grid detection (E-2), OKLab, palette (E-3 to E-5).

## Export (`src/engine/export/`)

Pure encoders and parsers, no DOM and no dependency (the zlib/DEFLATE compressor, CRC-32 and Adler-32 are implemented in-house: greedy LZ77 with hash chains, one fixed-Huffman block; PNG rows use adaptive filters).

| Export                                                                | Purpose                                                                                                                                                      |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `encodePngIndexed(width, height, indices, palette, { scale? })`       | Indexed PNG (colour type 3), bit depth 1/2/4/8 from palette size. `-1` indices become a transparent entry appended to `PLTE` + `tRNS`. Returns `Uint8Array`. |
| `encodePngRgba(image, { scale? })`                                    | RGBA PNG from a `PixelBuffer`. `scale` is an integer nearest-neighbour upscale (default 1).                                                                  |
| `formatGpl` / `formatHex` / `formatJascPal` (`formatPalette(fmt, …)`) | GIMP `.gpl` (optional names), Lospec-style `.hex`, JASC `.pal` (CRLF). `Rgb[]` in, string out.                                                               |
| `parseGpl` / `parseHex` / `parseJascPal` (`parsePalette(fmt, …)`)     | Tolerant of CRLF, BOM, blank lines and comments. Return `{ colors, names, name? }`; throw on a wrong `.gpl`/`.pal` header.                                   |
| `crc32`, `adler32`, `zlibCompress`, `deflateRaw`                      | Building blocks, exposed for tests.                                                                                                                          |

```ts
const r = processPixelArt(source, options);
const png = encodePngIndexed(
  r.gridWidth,
  r.gridHeight,
  r.indices,
  r.palette.map(p => p.rgb),
  { scale: 8 },
);
const gpl = formatGpl(
  r.palette.map(p => p.rgb),
  { name: 'My palette' },
);
```
