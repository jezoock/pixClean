# pc-editor



<!-- Auto Generated Below -->


## Overview

The PixelClean editor: a header with the brand and the actions, a sidebar of settings panels and the view of the image.

It renders in the light DOM, as the dot-stash components it uses: their skins are stylesheet rules on their classes,
their slots are emulated in the light DOM, and some find their elements with `document` queries. Its stylesheets (its
structure and the PixelClean theme) are scoped to `pc-editor`, and its design tokens are custom properties of the
element: nothing reaches the host page, and the host overrides any token on `pc-editor`.

The view region shows the image in a `<pc-viewport>`: the test sprite or an imported image, cleaned by the engine with
the grid of the options. The "grid", "palette" and "export" panels hold `<pc-grid-settings>`, `<pc-palette>` and
`<pc-export-settings>`.

The editor owns the `EngineOptions`: the panels get them as props and report changes as events. An image comes in by the
"Importer" button, by a paste or by a drop on the editor; the listeners are on the element itself and removed when it is
disconnected.

## Properties

| Property       | Attribute       | Description                                                                                                                                                                                                                                                                                                                                      | Type                              | Default     |
| -------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------- | ----------- |
| `headingLevel` | `heading-level` | Heading level of the titles of the sidebar panels (`aria-level`), to fit the outline of the host page: the editor renders no heading element of its own.                                                                                                                                                                                         | `number`                          | `2`         |
| `hostPalette`  | --              | The palette of the host application, the default palette of the filter: hex strings (`'#ff0000'`), `[r, g, b]` arrays or `{ id?, rgb }` objects (`id` is the host's identifier of the colour, given back by the engine). The user can then switch to automatic colours, recolour, lock, delete, merge or add colours, and import a palette file. | `HostPaletteInput[] \| undefined` | `undefined` |
| `persist`      | `persist`       | Remembers the last settings and the user presets in the storage, and restores them at load. The settings are those of the presets: nothing that belongs to an image (grid, palette edits, background point). Off by default (the dev page turns it on): a host decides what its component writes.                                                | `boolean`                         | `false`     |
| `storage`      | --              | Where `persist` writes: an object with `get(key)` and `set(key, value)` (synchronous or returning a promise), for a host that has its own storage (a Tauri store, a database…). Without it, `localStorage` (when it is available).                                                                                                               | `PcStorage \| undefined`          | `undefined` |


## Events

| Event             | Description                                                                                     | Type                         |
| ----------------- | ----------------------------------------------------------------------------------------------- | ---------------------------- |
| `pcOptionsChange` | The options changed (grid settings, a new image): the detail is the normalized `EngineOptions`. | `CustomEvent<EngineOptions>` |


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

### Graph
```mermaid
graph TD;
  pc-editor --> pc-grid-settings
  pc-editor --> pc-export-settings
  pc-editor --> pc-palette
  pc-editor --> ds-trigger
  pc-editor --> ds-panel
  pc-editor --> pc-viewport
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


