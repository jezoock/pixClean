# pc-editor



<!-- Auto Generated Below -->


## Overview

The PixelClean editor: a header with the brand and the actions, a sidebar of settings panels and the view of the image.
It works standalone (the demo app: import, test sprite, PNG download) and as a filter plugin of a host editor
(`mode="plugin"`): the host gives an image (`image`, `setImage()`) and its palette (`hostPalette`), the user tweaks
the settings, and the host takes the result back (`pcApply`, or `apply()`), or the user cancels (`pcCancel`).

It renders in the light DOM, as the dot-stash components it uses: their skins are stylesheet rules on their classes,
their slots are emulated in the light DOM, and some find their elements with `document` queries. Its stylesheets (its
structure and the PixelClean theme) are scoped to `pc-editor`, and its design tokens are custom properties of the
element: nothing reaches the host page, and the host overrides any token on `pc-editor`.

The view region shows the image in a `<pc-viewport>`, cleaned by the engine with the grid of the options. The "grid",
"palette" and "export" panels hold `<pc-grid-settings>`, `<pc-palette>` and `<pc-export-settings>`.

The engine runs off the main thread, in a Web Worker (`createEngineClient`): the latest request wins, a `ds-loader`
shows while it computes, and an error is shown in a `ds-toaster` and sent as `pcError`. Without a usable worker, the
engine runs in the main thread, with the same results.

The editor owns the `EngineOptions`: the panels get them as props and report changes as events, and the host follows
them with `pcChange` (and may set them with `options`). In standalone mode, an image also comes in by the "Importer"
button, by a paste or by a drop on the editor; the listeners are on the element itself and removed when it is
disconnected.

## Properties

| Property        | Attribute       | Description                                                                                                                                                                                                                                                                                                                                      | Type                                                                                                                                                                                                                                                                                                                                                                                                                                             | Default        |
| --------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------- |
| `headingLevel`  | `heading-level` | Heading level of the titles of the sidebar panels (`aria-level`), to fit the outline of the host page: the editor renders no heading element of its own.                                                                                                                                                                                         | `number`                                                                                                                                                                                                                                                                                                                                                                                                                                         | `2`            |
| `hostPalette`   | --              | The palette of the host application, the default palette of the filter: hex strings (`'#ff0000'`), `[r, g, b]` arrays or `{ id?, rgb }` objects (`id` is the host's identifier of the colour, given back by the engine). The user can then switch to automatic colours, recolour, lock, delete, merge or add colours, and import a palette file. | `HostPaletteInput[] \| undefined`                                                                                                                                                                                                                                                                                                                                                                                                                | `undefined`    |
| `image`         | `image`         | The image to clean: a `PixelBuffer` or `ImageData`, an `HTMLImageElement`, `HTMLCanvasElement` or `ImageBitmap`, a `Blob`/`File`, or a URL (see `PcImageInput`). It is copied or decoded, and its grid detected unless `options` gives one. Same as `setImage()`.                                                                                | `Blob \| HTMLCanvasElement \| HTMLImageElement \| ImageBitmap \| ImageData \| OffscreenCanvas \| PixelBuffer \| URL \| string \| undefined`                                                                                                                                                                                                                                                                                                      | `undefined`    |
| `mode`          | `mode`          | `standalone` (default): the demo app, with the "Importer" and "Exporter PNG" actions, paste and drop. `plugin`: inside a host editor, which gives the image: those actions are replaced by "Annuler" (`pcCancel`) and "Appliquer" (`pcApply`).                                                                                                   | `"plugin" \| "standalone"`                                                                                                                                                                                                                                                                                                                                                                                                                       | `'standalone'` |
| `options`       | --              | Engine options to start from (`EngineOptionsInput`: any subset, normalized), e.g. the `options` of an earlier `pcApply`. Two-way: the editor sends its options with `pcChange`; giving them back here changes nothing. A `pixelSize` here is applied to the next image instead of the grid detection.                                            | `Partial<Omit<EngineOptions, "grid" \| "version" \| "palette" \| "background" \| "output" \| "cleanup">> & { version?: number \| undefined; grid?: GridOptionsInput \| undefined; cleanup?: Partial<CleanupOptions> \| undefined; background?: BackgroundOptionsInput \| undefined; palette?: PaletteOptionsInput \| undefined; output?: Partial<OutputOptions> \| undefined; paletteOverrides?: PaletteOverride[] \| undefined; } \| undefined` | `undefined`    |
| `persist`       | `persist`       | Remembers the last settings and the user presets in the storage, and restores them at load (unless the host gives `options`). The settings are those of the presets: nothing that belongs to an image (grid, palette edits, background point). Off by default (the dev page turns it on): a host decides what its component writes.              | `boolean`                                                                                                                                                                                                                                                                                                                                                                                                                                        | `false`        |
| `storage`       | --              | Where `persist` writes: an object with `get(key)` and `set(key, value)` (synchronous or returning a promise), for a host that has its own storage (a Tauri store, a database…). Without it, `localStorage` (when it is available).                                                                                                               | `PcStorage \| undefined`                                                                                                                                                                                                                                                                                                                                                                                                                         | `undefined`    |
| `workerFactory` | --              | Builds the engine worker (wins over `workerUrl`): a worker of the host's bundle, a worker from a Blob…                                                                                                                                                                                                                                           | `(() => WorkerLike \| Worker) \| undefined`                                                                                                                                                                                                                                                                                                                                                                                                      | `undefined`    |
| `workerUrl`     | `worker-url`    | URL of the engine worker script (module), e.g. `pixelclean/worker?url` with Vite, or an asset URL in Tauri.                                                                                                                                                                                                                                      | `string \| undefined`                                                                                                                                                                                                                                                                                                                                                                                                                            | `undefined`    |


## Events

| Event             | Description                                                                                                    | Type                          |
| ----------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `pcApply`         | "Appliquer" (or `apply()`): the final image, its indices and palette, and the options.                         | `CustomEvent<PcApplyDetail>`  |
| `pcCancel`        | "Annuler": the user gives up; the host closes the editor.                                                      | `CustomEvent<void>`           |
| `pcChange`        | The options changed (settings, palette, a new image, `reset()`): the detail is the normalized `EngineOptions`. | `CustomEvent<EngineOptions>`  |
| `pcError`         | An image could not be read, or the engine failed. The message is also shown in a toast.                        | `CustomEvent<PcErrorDetail>`  |
| `pcOptionsChange` | Same as `pcChange` (its former name, kept for compatibility).                                                  | `CustomEvent<EngineOptions>`  |
| `pcResult`        | A new result of the engine, debounced (the last of a burst): the `ProcessResult`, its image and its options.   | `CustomEvent<PcResultDetail>` |


## Methods

### `apply() => Promise<PcApplyDetail | undefined>`

Applies the result, as the "Appliquer" button: waits for the pending work, emits `pcApply` and returns its detail
(`undefined` without an image: nothing is emitted).

#### Returns

Type: `Promise<PcApplyDetail | undefined>`



### `getResult() => Promise<PcResultDetail | undefined>`

The current result, once the pending work is done: the `pcResult` detail, or `undefined` without an image.

#### Returns

Type: `Promise<PcResultDetail | undefined>`



### `reset() => Promise<void>`

Back to the starting settings: the `options` and `hostPalette` of the host (the palette edits are dropped), and the
grid of `options` or a new detection. Emits `pcChange`.

#### Returns

Type: `Promise<void>`



### `setImage(image: PcImageInput) => Promise<void>`

Shows an image (see `PcImageInput`): reads it, detects its grid (unless `options` gives one) and cleans it. Resolves
once the first result is computed; rejects when the image can not be read (after `pcError`).

#### Parameters

| Name    | Type                                                                                                                           | Description |
| ------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| `image` | `string \| PixelBuffer \| OffscreenCanvas \| ImageBitmap \| URL \| ImageData \| HTMLImageElement \| HTMLCanvasElement \| Blob` |             |

#### Returns

Type: `Promise<void>`




## CSS Custom Properties

| Name                             | Description                                                                                                     |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `--pc-editor-background`         | Background of the editor, behind the image of the view.                                                         |
| `--pc-editor-border-color`       | Color of the lines between the regions.                                                                         |
| `--pc-editor-checker-color`      | Color of the dark squares of the checkerboard behind the image (transparency).                                  |
| `--pc-editor-checker-size`       | Size of a square of the checkerboard.                                                                           |
| `--pc-editor-color`              | Text color of the editor.                                                                                       |
| `--pc-editor-header-background`  | Background of the header (brand and actions).                                                                   |
| `--pc-editor-height`             | Height of the editor (`100%` of its container by default).                                                      |
| `--pc-editor-min-height`         | Minimum height of the editor.                                                                                   |
| `--pc-editor-sidebar-background` | Background of the sidebar.                                                                                      |
| `--pc-editor-sidebar-width`      | Width of the sidebar, beside the view (the sidebar goes above the view when the editor is narrower than 56rem). |


## Dependencies

### Depends on

- [pc-grid-settings](../pc-grid-settings)
- [pc-export-settings](../pc-export-settings)
- [pc-palette](../pc-palette)
- ds-trigger
- ds-panel
- [pc-viewport](../pc-viewport)
- ds-loader
- ds-toaster

### Graph
```mermaid
graph TD;
  pc-editor --> pc-grid-settings
  pc-editor --> pc-export-settings
  pc-editor --> pc-palette
  pc-editor --> ds-trigger
  pc-editor --> ds-panel
  pc-editor --> pc-viewport
  pc-editor --> ds-loader
  pc-editor --> ds-toaster
  pc-grid-settings --> ds-select
  pc-grid-settings --> ds-field
  pc-grid-settings --> ds-trigger
  pc-grid-settings --> ds-range
  pc-grid-settings --> ds-toggle
  pc-grid-settings --> ds-tooltip
  pc-export-settings --> ds-select
  pc-export-settings --> ds-field
  pc-export-settings --> ds-toggle-group
  pc-export-settings --> ds-toggle
  pc-export-settings --> ds-trigger
  pc-palette --> ds-select
  pc-palette --> ds-trigger
  pc-palette --> ds-toggle
  pc-palette --> ds-range
  pc-palette --> ds-tooltip
  pc-palette --> ds-badge
  pc-palette --> ds-field
  pc-viewport --> ds-toggle-group
  pc-viewport --> ds-toggle
  pc-viewport --> ds-trigger
  style pc-editor fill:#f9f,stroke:#333,stroke-width:4px
```

----------------------------------------------


