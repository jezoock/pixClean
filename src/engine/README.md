# PixelClean engine

Headless pixel-art clean-up filter: it takes an RGBA image that is _supposed_ to be pixel art (AI-generated, upscaled, blurred, with "mixels"), samples it on a grid, reduces it to a small palette and returns the clean logical-resolution image.

It is meant to run anywhere JavaScript runs: Node, a Web Worker, the main thread, Tauri.

To run it off the main thread, use `createEngineClient()` (see the main README, "Moteur hors du fil principal").

```ts
import { autoDetectGrid, processPixelArt, normalizeOptions, type PixelBuffer } from './engine';

const source: PixelBuffer = { width, height, data }; // data: Uint8ClampedArray, RGBA
const grid = autoDetectGrid(source); // { pixelSize, offsetX, offsetY, pixelSizeX, pixelSizeY, confidence }
const { pixelSize, offsetX, offsetY } = grid.confidence >= 0.5 ? grid : { pixelSize: 1, offsetX: 0, offsetY: 0 };
const result = processPixelArt(source, { pixelSize, offsetX, offsetY, maxColors: 12, despeckle: true });

result.image; // PixelBuffer at output resolution (result.output.width x height): 1 px per cell by default
result.output; // { mode, width, height, scale, offsetX, offsetY }: size and cell mapping of result.image (see Output size)
result.indices; // Int16Array at grid resolution, -1 = transparent, otherwise a palette index
result.palette; // [{ index, id, rgb, hex, count, baseRgb, source, locked, edited }], sorted by descending count
result.unmatchedEdits; // ids of edits that found no entry in this run
result.background; // { mask, count, colors }: cells removed as background (see Background removal)
result.grid; // { kind, xs, ys, cells, insertedColumns, insertedRows, passes, uncleanCells }: where the cells lie on the source (see Multi-pass grid)
```

Pipeline order: grid placement (uniform, or multi-pass refinement) -> sampling -> background removal -> quantisation (palette) -> despeckle -> cleanup (pixel-perfect lines) -> palette ordering.

## API

| Export                                                                                                                                    | Purpose                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `processPixelArt(source, options?, context?)`                                                                                             | Full pipeline: sample, resolve the palette, (despeckle), (cleanup), order palette. Options are normalised internally.                                                                                    |
| `autoDetectGrid(source)`                                                                                                                  | Estimates `{ pixelSize, offsetX, offsetY }`. _Known to be unreliable; being reworked in E-2._                                                                                                            |
| `normalizeOptions(input?)`                                                                                                                | Fills defaults, clamps every value, migrates v1 options. Never throws. Idempotent.                                                                                                                       |
| `setPaletteColor`, `lockPaletteColor`, `deletePaletteColor`                                                                               | Palette edit helpers: `(options, entry, ...)` -> new normalised options (see [Palette](#palette)).                                                                                                       |
| `mergePaletteColors`, `addPaletteColor`, `resetPaletteColor`                                                                              | More edit helpers. `addPaletteColor` returns `{ options, id }`.                                                                                                                                          |
| `anchorLegacyOverrides(options, result)`                                                                                                  | Turns v1 rank-based overrides into stable edits.                                                                                                                                                         |
| `DEFAULT_OPTIONS`, `DEFAULT_PALETTE_OPTIONS`, `DEFAULT_BACKGROUND_OPTIONS`, `DEFAULT_OUTPUT_OPTIONS`, `DEFAULT_CLEANUP_OPTIONS`, `LIMITS` | Defaults (frozen) and accepted ranges.                                                                                                                                                                   |
| `DEFAULT_GRID_OPTIONS`, `DEFAULT_MULTIPASS_OPTIONS`                                                                                       | Defaults of the `grid` group (frozen).                                                                                                                                                                   |
| `GRID_RECOMPUTE_MODES`, `GRID_ADAPT_MODES`, `GRID_EXTRA_MODES`                                                                            | `'uniform'`/`'multipass'`, `'lines'`/`'cells'`, `'keep-all'`/`'preserve-ratio'` (see [Multi-pass grid](#multi-pass-grid)).                                                                               |
| `OPTIONS_VERSION`                                                                                                                         | Current options version (`7`).                                                                                                                                                                           |
| `OUTPUT_MODES`                                                                                                                            | `'grid'`, `'scale'`, `'source'`: the size of `result.image` (see [Output size](#output-size)).                                                                                                           |
| `REDMEAN_METRIC`, `OKLAB_METRIC`, `DEFAULT_METRIC`, `getMetric`, `ColorMetric`                                                            | The colour distances (see [Colour distance](#colour-distance)).                                                                                                                                          |
| `rgbToOklab`, `oklabToRgb`                                                                                                                | sRGB <-> OKLab conversion (8-bit in/out, clamped).                                                                                                                                                       |
| `rgbToHex`, `hexToRgb`, `SAMPLING_MODES`, `PALETTE_SOURCES`                                                                               | Colour helpers and enumerations.                                                                                                                                                                         |
| Types                                                                                                                                     | `PixelBuffer`, `EngineOptions`, `EngineOptionsInput`, `GridOptions`, `MultipassOptions`, `GridGeometry`, `PaletteOptions`, `BackgroundOptions`, `BackgroundResult`, `PaletteEntry`, `ProcessResult`, ... |

Internal modules (`sampling`, `multipass`, `background`, `quantize`, `palette`, `palette-edits`, `color-metric`, `despeckle`, `cleanup`, `grid-detect`, `color`, `options`, `render`, `pipeline`) are not part of the public API; import from `index.ts` only.

## Input / output contract

- **Input image**: `PixelBuffer = { width, height, data: Uint8ClampedArray }`, RGBA, 8 bits per channel, row-major, **not premultiplied**, `data.length === width * height * 4`. A DOM `ImageData` satisfies this structurally; you can pass it as is.
- **Output image**: a new `PixelBuffer` at output resolution (`result.output.width x result.output.height`): `gridWidth x gridHeight` in the default `grid` mode, see [Output size](#output-size). Opaque pixels have alpha 255, transparent ones are `0,0,0,0`. `indices` and `palette` are always at grid resolution.
- **Not validated**: the engine trusts the shape of the buffer (no check of `data.length`). Garbage in, garbage out.

## Options

`EngineOptions` is plain JSON (no `Map`, `Set`, class, typed array or `undefined`; unset values are `null`), versioned with `version: 7`, and safe for `postMessage`, `structuredClone` and `JSON.stringify`.

| Option                     | Default      | Range / values                                                                           |
| -------------------------- | ------------ | ---------------------------------------------------------------------------------------- |
| `version`                  | `7`          | always `7`                                                                               |
| `pixelSize`                | `1`          | 1 to 4096, fractions allowed                                                             |
| `offsetX`/`offsetY`        | `0`          | 0 to 65536 (source pixels)                                                               |
| `grid.recompute`           | `'uniform'`  | `'uniform'`, `'multipass'` (see [Multi-pass grid](#multi-pass-grid))                     |
| `grid.wholePixels`         | `false`      | boolean: `pixelSize` and the offsets are rounded to integers by `normalizeOptions`       |
| `grid.multipass.adapt`     | `'lines'`    | `'lines'` (irregular grid), `'cells'` (free cells)                                       |
| `grid.multipass.tolerance` | `0.95`       | 0.5 to 1: share of a cell's pixels that must be of its main colour (see Mixed cells)     |
| `grid.multipass.maxPasses` | `6`          | integer 1 to 32                                                                          |
| `grid.multipass.extra`     | `'keep-all'` | `'keep-all'`, `'preserve-ratio'`                                                         |
| `samplingMode`             | `'mode'`     | `'mode'`, `'center'`, `'median'`, `'average'`                                            |
| `maxColors`                | `16`         | integer 1 to 256: palette budget, fixed colours (locked, added) count first              |
| `alphaThreshold`           | `128`        | integer 0 to 255                                                                         |
| `despeckle`                | `false`      | boolean                                                                                  |
| `cleanup.pixelPerfect`     | `false`      | boolean: pixel-perfect 1-px lines (see [Pixel-perfect cleanup](#pixel-perfect-cleanup))  |
| `metric`                   | `'redmean'`  | `'redmean'`, `'oklab'`: colour distance, see [Colour distance](#colour-distance)         |
| `background.mode`          | `'off'`      | `'off'`, `'auto'`, `'color'`, `'point'` (see [Background removal](#background-removal))  |
| `background.colors`        | `[]`         | `[r, g, b][]`, max 8, no duplicates (`color` mode)                                       |
| `background.point`         | `null`       | `{ x, y }` in source pixels (`point` mode)                                               |
| `background.tolerance`     | `16`         | integer 0 to 255: largest per-channel difference                                         |
| `background.connectedOnly` | `true`       | boolean                                                                                  |
| `palette.source`           | `'auto'`     | `'auto'`, `'host'`, `'seeded'`                                                           |
| `palette.hostColors`       | `[]`         | `{ id, rgb }[]` (input may also be `[r, g, b]`, id then `host-<position>`), max 256      |
| `palette.limitHostColors`  | `false`      | boolean (`host` source)                                                                  |
| `palette.edits`            | `[]`         | `PaletteEdit[]`, one per id (last wins), sorted by id, max 512                           |
| `palette.legacyOverrides`  | `[]`         | `{ index, rgb }[]`, migrated from v1                                                     |
| `output.mode`              | `'grid'`     | `'grid'` (1 px per cell), `'scale'` (blocks of `output.scale`), `'source'` (source size) |
| `output.scale`             | `1`          | integer 1 to 64: rendered pixels per cell side (`scale` mode; kept in the other modes)   |

`processPixelArt` accepts a partial, even untrusted object (e.g. parsed JSON) and calls `normalizeOptions` itself: unknown, mistyped or non-finite values fall back to the default, out-of-range numbers are clamped.

### Migration

**v6 to v7**: v7 adds `grid.wholePixels`. v6 options (no flag) normalise to `false`: fractional sizes and offsets stay allowed, exactly as in v6. With `true`, `normalizeOptions` rounds `pixelSize` (at least 1), `offsetX` and `offsetY` after clamping them, so whatever sets them (a UI field, a detection, a preset, a host) gets whole source pixels.

**v5 to v6**: v6 adds the `grid` group. v5 options (no `grid`) normalise to `recompute: 'uniform'`, which behaves exactly like v5 (the `multipass` settings get their defaults and are only used in `multipass` mode).

**v4 to v5**: v5 adds the `cleanup` group. v4 options (no `cleanup`) normalise to `pixelPerfect: false`, which behaves exactly like v4. Later rules go in the same group as new flags (off by default), so they need no new version.

**v3 to v4**: v4 adds the `output` group. v3 options (no `output`) normalise to `mode: 'grid'`, one pixel per cell, which renders exactly as v3 did.

**v2 to v3**: v3 adds the `background` group. v2 options (no `background`) normalise to `mode: 'off'`, which behaves exactly like v2.

**From v1**

v1 options (`version: 1`, or no `version`) had `paletteOverrides: { index, rgb }[]`, where `index` was a rank in the frequency-sorted palette of the current run. `normalizeOptions` moves them to `palette.legacyOverrides`, which renders exactly as v1 did, so an old document looks the same. Ranks are not stable, so convert them as soon as a result is available: `options = anchorLegacyOverrides(options, processPixelArt(source, options))` replaces each one with an anchored edit on the entry it pointed to. On `version: 2` options, a top-level `paletteOverrides` is ignored.

## Output size

`output.mode` chooses the size of `result.image`. The grid (`indices`, `palette`, edits, background) is the same in every mode; only the rendered RGBA changes.

| Mode     | `result.image` is                                                                                                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `grid`   | `gridWidth x gridHeight`, one pixel per cell (default, as before).                                                                                                                          |
| `scale`  | `gridWidth*scale x gridHeight*scale`: every cell is a `scale x scale` block (nearest-neighbour). `scale` is an integer 1 to 64; it is lowered when a side would exceed 16384 px.            |
| `source` | the source's `width x height`: every cell is a block aligned on the grid (`pixelSize`, `offsetX`/`offsetY`, or the refined `result.grid`), and the cells at the edges extend to the border. |

```ts
const r = processPixelArt(source, { pixelSize: 8, offsetX: 3, offsetY: 2, output: { mode: 'scale', scale: 4 } });
r.output; // { mode: 'scale', width: r.gridWidth * 4, height: r.gridHeight * 4, scale: 4, offsetX: 0, offsetY: 0 }
```

`result.output` maps the image back to the cells. Cell `(gx, gy)` covers the rendered columns `[bx(gx), bx(gx + 1))` and rows `[by(gy), by(gy + 1))`, with `bx(k) = round(offsetX + k * scale)`, except `bx(0) = 0` and `bx(gridWidth) = width` (same on the y axis). In `grid` and `scale` modes that is `gx * scale` (`scale` is 1 in `grid`); in `source` mode `scale` is the (possibly fractional) `pixelSize` and the edges are rounded the way the sampler rounds them. So `indices[gy * gridWidth + gx]` is the cell behind any rendered pixel.

- **Source mode and a multi-pass grid**: with `result.grid.kind` other than `uniform`, the blocks are the real source rectangles of the cells: cell `(gx, gy)` covers `[xs[gx], xs[gx + 1]) x [ys[gy], ys[gy + 1])` of `result.grid`, with `xs[0]`/`ys[0]` taken as 0 and the last boundaries as the image size; for `cells`, every cell is then painted again over its own rectangle (`result.grid.cells`), in row-major order. `output.scale` and the offsets still report the uniform grid there, for reference only.
- **Source mode and partial cells**: the grid covers `[offsetX, offsetX + gridWidth * pixelSize)`. The strip before the offset and the remainder after the last cell are not sampled; they take the colour of the nearest edge cell (and its transparency), so the output has the source size without holes.
- **Scale limit**: `output.scale` is lowered (never raised) so that `width` and `height` stay within `LIMITS.outputSide` (16384). `result.output.scale` is the scale actually used.
- The `indices` buffer and the palette are not affected by the output mode, so changing it never changes the palette ids or the edits.

## Multi-pass grid

With a uniform grid, upscaled or resampled pixel art whose source pixels are not all the same size (e.g. 5, 6 and 7 px wide for a 6x upscale) gives cells that straddle two source pixels: a cell shows several colours. `grid.recompute: 'multipass'` starts from the uniform grid (`pixelSize`, offsets) and puts the cell edges on the colour edges of the source, so that no source pixel bleeds into a neighbouring cell.

```ts
const r = processPixelArt(source, { pixelSize: 6, grid: { recompute: 'multipass', multipass: { adapt: 'lines', tolerance: 0.95, maxPasses: 6, extra: 'keep-all' } } });
r.grid.xs; // column boundaries in source pixels, e.g. [0, 5, 11, 18, 23, ...]
r.grid.uncleanCells; // cells still mixed after refinement
```

**Labels.** Every source pixel is labelled with the nearest of the image's main colours under `metric`: the main colours of the grid's cells (the densest 5-bit colour neighbourhood of each cell, averaged), merged when closer than half the metric's match threshold, without anti-aliasing blends (a colour within a third of the way from a stronger main colour to another one). Pixels below `alphaThreshold` are their own "transparent" colour.

**Edges.** Along each axis, a pixel votes for the boundary just before it when the colour step there is the steepest of its neighbourhood (a local maximum of the colour distance between neighbouring pixels, at least a fifth of the match threshold; an opaque / transparent step always counts) and the labels on both sides differ (2 px away when the period is at least 3 px). A blurred edge votes once, on its steepest step; noise, JPEG blocks and ringing inside one colour do not vote. The votes of a boundary, summed over all rows (columns), are its evidence.

**`adapt: 'lines'`** (irregular grid): every column has its own width and every row its own height; boundaries stay straight lines. For each axis, all the boundaries are chosen at once by dynamic programming: they maximise the evidence they sit on, every column being half a period to 1.5 periods wide, with a mild preference for widths near the period that only decides where the source shows no edge (e.g. between two identical rows, the line lands halfway). Stretches without any edge wider than a cell, such as a transparent margin, get the fewest columns that are no wider than the widest column seen elsewhere, evenly spaced: no line is drawn without evidence unless a cell would otherwise be wider than a real one. The grid may extend to the image border (the partial cell the uniform grid's offset leaves out becomes a cell when it is wide enough); a strip narrower than half a period at either end may be left out (a partial cell, as in the uniform grid). Pass 1 starts from `pixelSize`; each further pass labels the pixels again from the refined cells and uses the period each axis shows (the mean width of the cells between supported lines), until a pass confirms the lines or `maxPasses` (1 to 32, default 6) is reached; this usually takes 2 or 3 passes, and the result does not depend on the starting pixel size within about 10 %. Linear in the image size per pass (the search is O(length x period) per axis).

**`adapt: 'cells'`** (free cells): the `lines` grid, then each cell that is still mixed moves its own four edges independently (within half a period of the lattice) onto the strongest edge of its own band of pixels, and each clean neighbour of a mixed cell moves the edge they share the same way. The rows x columns lattice is kept, but neighbouring rectangles may overlap or leave small gaps.

**Mixed cells** (`tolerance`, 0.5 to 1, default 0.95). A cell is clean when at least `tolerance` of its pixels are of its main colour (its most frequent label). A pixel of another label still counts as the main colour when:

- its colour is within two thirds of the match threshold of the main colour (noise and compression swap such near-identical colours pixel by pixel, e.g. a dark outline and a dark pupil);
- it is isolated: no pixel of its label next to it (4-neighbours) in the cell, i.e. a mislabelled noise pixel;
- it lies on the cell's outer ring and is not the colour of the cell beyond that side (the main colour of the band outside, as deep as half the cell): the blur fringe of a well-placed edge, a blend that often looks like a third colour.

A strip of the neighbouring source pixel inside the cell has the neighbour's colour, so it counts, even one pixel wide: that is an overflow. On a ring side at the image border there is no neighbour, and the pixel counts. `uncleanCells` is this count on the final geometry (after `preserve-ratio`, whose duplicates count as the parts of the source they cover).

**Extra pixels** (`extra`): source pixels larger or smaller than `pixelSize`, and margins given the fewest cells, change the number of columns or rows.

- `keep-all` (default): every resulting column and row is kept; the output may be distorted compared with the source.
- `preserve-ratio`: columns (or rows) are added until the columns / rows ratio matches the ratio of the source area the grid covers (`xs[last] - xs[0]` by `ys[last] - ys[0]`), within rounding: columns are added up to `round(rows * spanX / spanY)` when there are fewer, else rows up to `round(columns * spanY / spanX)`; nothing is added when the grid already has that ratio. Each added column is a copy of the widest column (one at a time, by width per copy, ties to the first): its source span is split in near-equal parts and every part gets the original's colours, never transparent padding.

**Result: `result.grid`** (`GridGeometry`, also filled in `uniform` mode):

| Field                             | Meaning                                                                                                                                                                                                                      |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`                            | `'uniform'`, `'lines'` or `'cells'`.                                                                                                                                                                                         |
| `xs`, `ys`                        | `number[]` of `gridWidth + 1` / `gridHeight + 1` integer source boundaries, non-decreasing: column `gx` covers `[xs[gx], xs[gx + 1])`. Uniform: `round(offsetX + k * pixelSize)` clamped to the image. `cells`: the lattice. |
| `cells`                           | `cells` only (else `null`): `Int32Array`, 4 integers per cell, row-major `[x0, y0, x1, y1]` (end exclusive): the source rectangle each cell was sampled from.                                                                |
| `insertedColumns`, `insertedRows` | Output columns / rows (ascending) that are `preserve-ratio` copies of the one before them.                                                                                                                                   |
| `passes`                          | Refinement passes run (`lines` passes, the last one confirming the lines unless `maxPasses` stops them, plus the most rounds a free cell needed); 0 in `uniform` mode.                                                       |
| `uncleanCells`                    | Mixed cells of this geometry (see Mixed cells; copies count as the parts they cover); `null` in `uniform` mode (not computed, to stay fast).                                                                                 |

The grid overlay of a UI is `xs` x `ys` (and the `cells` rectangles for free cells). Sampling uses each cell's source rectangle with `samplingMode`; `background.point` is located on the refined grid. Everything stays deterministic. It runs in time linear in the image per pass: a 512 x 512 source takes about 0.1 s in Node.

Quality on the realistic fixtures of `test/fixtures/e2e` (a 48 x 48 sprite upscaled with source pixels of 6 to 8 px, blurred, noised, and in one of them run through JPEG-like artefacts) is measured by `node scripts/e2e/measure-multipass.mjs`: from the auto-detected grid, `lines` finds the 48 x 48 grid with its edges within 2 px of the true ones (0.1 to 0.2 px on average), 99 to 99.96 % of the cells get the right colour, and at most one cell is mixed at the default tolerance (`src/engine/multipass-fixtures.spec.ts` checks it).

## Background removal

An opaque background (a flat colour, or a smooth gradient as in the demo sprite) would take palette slots and stay opaque in the output. With `background.mode` other than `off`, matching cells become transparent (`indices` -1, alpha 0) **after sampling and before quantisation**: they are never counted for `maxColors` and never appear in `result.palette`. It works on the sampled logical cells, whatever the palette source (`auto`, `host`, `seeded`).

| Mode    | Background is                                                                                                                                                                                       |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `off`   | nothing (default: the previous behaviour, bit for bit).                                                                                                                                             |
| `auto`  | found from the border cells: the longest run of border cells that change by at most `tolerance` from one to the next, plus every border cell of the same colours (past a sprite touching the edge). |
| `color` | cells within `tolerance` of one of `background.colors`.                                                                                                                                             |
| `point` | the colour of the cell under `background.point` (source pixels, mapped through `pixelSize`/`offset`; a point outside the image takes the nearest cell). Nothing is removed if there is no point.    |

- **Tolerance** is the largest difference on any RGB channel (0 to 255), not a colour-metric distance, so it is independent of `color-metric.ts`.
- **Flat or gradient**: in `auto`, if every background border colour is within `tolerance` of their mean, the background is that colour and cells are matched against it. Otherwise it is a gradient: the flood follows it from cell to cell, a cell joining when it is within `tolerance` of the removed cell next to it (so the tolerance is per step: slow gradients work with a small one). `point` also follows gradients. `color` always matches the given colours.
- **`connectedOnly: true`** (default): only cells connected (4-neighbours) to the image border (or to the picked cell for `point`) are removed, so an interior area of the background colour, e.g. the inside of a ring, is kept. **`false`**: every cell matching a background colour is removed, holes included. For a gradient this means every cell within `tolerance` of a border colour.
- Already transparent cells are never counted and do not connect regions. In `auto`, nothing is removed if less than 20 % of the border looks like one background.
- **Limit**: it is colour-based. A sprite colour within `tolerance` of the background that connects to it is removed too (the demo sprite's near-black outline is within a few levels of its background: use a tolerance of about 3 there, or `connectedOnly: false` with explicit colours).

`result.background` tells the UI what was removed: `mask` (a `Uint8Array`, one byte per logical pixel, 1 = removed), `count`, and `colors`, the colours matched against (`auto`: the detected one, or up to 8 samples along a gradient; empty when nothing was found).

```ts
const result = processPixelArt(source, { pixelSize: 8, maxColors: 12, background: { mode: 'auto', tolerance: 16 } });
result.background.count; // cells made transparent
result.palette; // never contains the background
```

## Pixel-perfect cleanup

`cleanup.pixelPerfect: true` runs `cleanup.ts` on the quantised index grid, after despeckle and before the palette is counted and ordered (so `count`s and the image match the cleaned grid). It fixes 1-px lines only, and is deliberately conservative: when in doubt, a cell is left alone.

Definitions, per colour `c` (transparent cells are never a line; out-of-bounds cells match nothing):

- **thin cell**: a cell of colour `c` that belongs to no 2x2 block of `c`. Every cell of a fill or of a line 2 px thick or more is in such a block, so it is never touched.

**L rule** (doubled corners, the classic pixel-perfect rule). A cell `p` of colour `c` is removed when all of these hold:

1. it has exactly two orthogonal neighbours of colour `c`, one horizontal (`H`) and one vertical (`V`): an L of three cells;
2. the diagonal between `H` and `V` is not `c` (else it is a 2x2 block), nor is the opposite diagonal (it would only be connected through `p`);
3. `H` and `V` are thin;
4. it is a stair step, not a right angle: at least one arm (`H` or `V`) is a single cell (the line does not go on straight past it) and the line turns there (that arm has another neighbour of colour `c`). So rectangle corners, steps between two straight runs, a 1-cell serif at the end of a line and a standalone 3-cell L all stay.

`H` and `V` are diagonal neighbours, so the line stays 8-connected.

**Bump rule** (orphan stair steps / jaggies). A cell `p` sticking out of a straight 1-px line by one cell (`.X.` over `X.X`) moves back into it when: its only neighbours of colour `c` are the two line cells next to the gap; the line goes on straight for at least two cells on each side of the gap and those cells are thin; the gap is not `c` and filling it does not thicken the line (the three cells beyond the gap are not `c`). The gap takes colour `c`. A bump 2 cells wide, or on a line of 1-cell arms (a chevron), is a shape and stays.

**Replacement colour**: a removed or moved cell takes the weighted majority of its 8-neighbours that are not `c` (orthogonal 2, diagonal 1; the gap being filled does not vote). Transparent (-1) votes like a colour, so a corner sticking out into the transparent area becomes transparent. Ties go to the first candidate in N, E, S, W, NE, SE, SW, NW order.

**Order and fixed point**: a pass scans the grid in raster order applying the L rule in place (so of two adjacent corners of the same step, only the first is removed), then the bump rule the same way. Passes repeat until one changes nothing (at most `PIXEL_PERFECT_MAX_PASSES` = 16), so the output is a fixed point: cleaning it again changes nothing. The scan order is fixed, so the result is deterministic, though not rotation-symmetric (a staircase may keep its first or its last end cell depending on orientation).

Isolated cells (e.g. an eye highlight) have no neighbour of their colour and are never touched; despeckle is the option for those.

## Palette

### Sources

- **`auto`**: deterministic K-Means++ (`options.metric`, Redmean by default, zero dithering) on the sampled cells, `maxColors` colours.
- **`host`**: the host palette is used as is: every cell takes its nearest host colour. Unused host colours are left out of `result.palette`. With `limitHostColors`, only the `maxColors` most used host colours are kept (a colour is "used" by the cells for which it is the nearest), then cells are mapped to the nearest kept one.
- **`seeded`**: K-Means++ whose free centroids start from the most used host colours (up to the budget, unused ones are skipped); the rest of the budget is filled by K-Means++. Seeded entries keep their host id and `source: 'host'`, but their colour moves to the mean of their cluster.

The `id` of a host colour is the host's own identifier: map `result.palette[i].id` back to the host palette.

### Stable identities and edits

Every entry has an `id`. Edits (`palette.edits`) are keyed by it, so they follow the colour, not a rank:

| Edit     | Fields                     | Effect                                                                                                                                  |
| -------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| recolour | `rgb`                      | Output colour replaced; the clustering is unchanged (`baseRgb` keeps the computed colour).                                              |
| lock     | `locked`                   | Fixed centroid at `rgb ?? anchor`: it never moves, attracts its cells, and stays in the palette across recomputes, even with 0 cells.   |
| delete   | `deleted`                  | Entry removed; each of its cells goes to its nearest remaining entry. Ignored if it would leave no entry.                               |
| merge    | `mergeInto: id`            | The cells take the target entry (chains are followed; a cycle or a missing target leaves the entry as is). The target keeps its colour. |
| add      | `added`, `anchor` = colour | A user colour, fixed like a locked one, with `source: 'added'`.                                                                         |

How an edit finds its entry again after the image or the settings change:

1. **Locked and added** colours are fixed centroids: they are always there.
2. **Host colours** (`host`, `seeded`) are found by id.
3. **Other edits** carry an `anchor`, the computed colour of the entry when it was edited. After quantisation, they are bound to the computed clusters by nearest anchor (greedy over all pairs, within the metric's `matchThresholdSq`). Quantisation itself ignores them, so recolouring, deleting or merging never moves the other colours.
4. If a **recoloured** entry's colour is still in the image but lost its cluster (typically when `maxColors` goes down and two colours merge), the image is quantised again with the recoloured anchors as seeds, so changing the colour count keeps edited colours.

An edit that finds nothing (its colour left the image) is listed in `result.unmatchedEdits`; it stays in the options and applies again when its colour comes back.

Unedited computed entries get fresh ids `c1`, `c2`... in frequency order. To keep them stable across recomputes (e.g. for a selection in the UI), pass the previous palette: `processPixelArt(source, options, { previousPalette: previous.palette })`. Each unedited entry then takes the id of the previous entry nearest in colour (within the threshold); new entries get ids never used by the previous palette. `previousPalette` only affects ids, never colours or indices.

`maxColors` is the budget of the quantisation: fixed colours (locked, added, locked host colours) are counted first, and all of them are kept even beyond the budget; deleted and merged entries still use their slot. A UI that adds a colour usually raises `maxColors` by one.

### Edit helpers

The helpers take options and an entry of the result computed from those options (`{ id, baseRgb }` is enough) and return new normalised options; run `processPixelArt` again to see the change.

```ts
let options = normalizeOptions({ pixelSize: 8, maxColors: 12 });
let result = processPixelArt(source, options);
const [skin, outline] = result.palette;

options = setPaletteColor(options, skin, [255, 204, 170]); // recolour (null restores)
options = lockPaletteColor(options, outline); // lock (false unlocks)
options = deletePaletteColor(options, result.palette[5]);
options = mergePaletteColors(options, result.palette[6], skin);
({ options } = addPaletteColor(options, [255, 0, 77])); // returns { options, id }
options = resetPaletteColor(options, skin.id); // forget the entry's edits

result = processPixelArt(source, options, { previousPalette: result.palette });
```

### Result palette

`PaletteEntry = { index, id, rgb, hex, count, baseRgb, source, locked, edited }`: `index` is the value used in `indices` (it changes between runs, `id` does not), `rgb`/`hex` the output colour, `baseRgb` the computed (or host) colour before an override (the anchor to use for an edit), `source` `'auto' | 'host' | 'added'`, `edited` true when an override colour is applied. Sorted by descending `count`; entries with no cell are left out, except locked and added colours (`count: 0`).

### Colour distance

Every colour comparison (quantisation, nearest-colour mapping, edit and previous-palette matching) goes through a `ColorMetric` (`color-metric.ts`): `distSq(r1, g1, b1, r2, g2, b2)` and `matchThresholdSq`, the largest squared distance at which two colours are still "the same entry", in the metric's units. The pipeline picks the metric from `options.metric`:

- **`redmean`** (default): Redmean in sRGB, threshold 96 (about 32 levels on every channel). Centroids are the sRGB mean of their cluster, as before E-5.
- **`oklab`**: sRGB -> linear -> OKLab (Ottosson), Euclidean distance, threshold 0.1. K-means averages centroids in OKLab and converts back to sRGB (rounded, clamped). The sRGB -> linear table is precomputed and K-means converts every colour once, so it is not slower than redmean (about 2x faster on the benchmark; `quantize.spec.ts` asserts <= 1.5x).

Why redmean stays the default: on synthetic gradients (greys, blues, a hue/value rainbow, skin tones) the two metrics give a comparable mean error (within a few percent either way) and neither wins consistently on worst-case error; OKLab is clearly better on perceptual nearest-colour mapping (e.g. dark navy goes to a pure blue host colour instead of a dark green). That is not enough to change existing output, so `metric: 'oklab'` is opt-in. Adding the option needed no migration: documents without `metric` normalise to `'redmean'` and render exactly as before. Switching the default later would need a migration (a new options version) that pins old documents to `'redmean'`.

## Guarantees

- **Pure**: no I/O, no global state, no mutation of `source` or `options`; every call returns fresh objects.
- **Deterministic**: same pixels and same options always give the same result, bit for bit (no `Math.random`, no time, no dependence on iteration order of host objects). This includes the multi-pass grid.
- **No DOM**: nothing from `DOM`/`WebWorker` libs. This is enforced by `src/engine/tsconfig.json` (`lib: ["ES2022"]`, no ambient types), checked from the test suite (`no-dom.spec.ts`) and by `npx tsc -p src/engine`.
- **Algorithms**: with no edit and the `auto` source, quantisation gives the same palette as the pre-refactor engine (K-Means++ with Redmean distance, 3-of-4 despeckle). Behaviour fixes are tracked separately: grid detection (E-2), OKLab (E-5, opt-in via `metric`).
- **`previousPalette`** only changes ids: same pixels and options give the same colours and indices with or without it.
- **Algorithms unchanged** from the pre-refactor engine (K-Means++ with Redmean distance, 3-of-4 despeckle), except grid detection, rewritten in E-2. Behaviour fixes are tracked separately: OKLab, palette (E-3 to E-5).
