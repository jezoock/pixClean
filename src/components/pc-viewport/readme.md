# pc-viewport



<!-- Auto Generated Below -->


## Overview

The view of the image: the source and the result of the engine, with a before/after divider, side by side, or alone.

Both images live in one plane, the plane of the source: the result is drawn at the place of its grid (`grid`), one
logical pixel being `grid.pixelSize` source pixels wide, so the two always line up, and the zoom and the pan are shared
by every mode. The canvases draw with nearest-neighbour sampling at the pixel density of the screen, so the pixels
stay crisp at any zoom.

Interactions: the wheel and a pinch zoom around the cursor; a drag, a drag with Space held or the middle button pans;
a click picks the colour under the cursor (`pcPickColor`). With the keyboard (the image takes the focus): the arrow
keys move the pixel cursor, Shift and the arrow keys pan, Enter picks, `+`, `-`, `0` (fit) and `1` (100%) zoom.

It renders in the light DOM like the rest of the editor. While it is connected it holds a `ResizeObserver` and, while
the pointer is over the image, `keydown` and `keyup` listeners on the document (to follow the Space key); every one is
released when it is disconnected.

## Properties

| Property         | Attribute         | Description                                                                                                                                                                                                                        | Type                                        | Default     |
| ---------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ----------- |
| `grid`           | --                | The cell grid of the result in the plane of the source: source pixels per logical pixel and the phase. It places the result over the source and draws the grid overlay. Without it, the result is stretched over the whole source. | `GridParams \| undefined`                   | `undefined` |
| `highlightIndex` | `highlight-index` | Index in `result.palette` of a colour to highlight: the pixels of the result that use it stay as they are and the others are dimmed (`--pc-viewport-dim-color`). `null` or none: no highlight. Only the result is dimmed.          | `null \| number \| undefined`               | `undefined` |
| `mode`           | `mode`            | How the images are shown: `split` (a divider, source on the left, result on the right), `side` (side by side, synchronized), `result` or `source`.                                                                                 | `"result" \| "side" \| "source" \| "split"` | `'split'`   |
| `result`         | --                | What the engine made of `source`. Without it, only the source is shown.                                                                                                                                                            | `ProcessResult \| undefined`                | `undefined` |
| `showGrid`       | `show-grid`       | Draws the cell grid over the source and the output pixels over the result.                                                                                                                                                         | `boolean`                                   | `false`     |
| `source`         | --                | The image to clean, as the engine reads it.                                                                                                                                                                                        | `PixelBuffer \| undefined`                  | `undefined` |


## Events

| Event          | Description                                                      | Type                            |
| -------------- | ---------------------------------------------------------------- | ------------------------------- |
| `pcPickColor`  | The colour of the pixel the user clicked (or picked with Enter). | `CustomEvent<PickColorDetail>`  |
| `pcViewChange` | The user changed the mode, the zoom or the grid.                 | `CustomEvent<ViewChangeDetail>` |


## Methods

### `actualSize() => Promise<void>`

Shows the image at 100%: one source pixel per CSS pixel, centred.

#### Returns

Type: `Promise<void>`



### `fit() => Promise<void>`

Fits the whole image in the view, centred.

#### Returns

Type: `Promise<void>`



### `zoomIn() => Promise<void>`

Zooms in by one step, around the centre of the view.

#### Returns

Type: `Promise<void>`



### `zoomOut() => Promise<void>`

Zooms out by one step, around the centre of the view.

#### Returns

Type: `Promise<void>`




## CSS Custom Properties

| Name                                  | Description                                                                                       |
| ------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `--pc-viewport-background`            | Background of the stage, around the image.                                                        |
| `--pc-viewport-border-color`          | Color of the lines between the toolbar, the stage and the status line.                            |
| `--pc-viewport-checker-a`             | Color of the light squares of the checkerboard behind the image (transparency).                   |
| `--pc-viewport-checker-b`             | Color of the dark squares of the checkerboard behind the image.                                   |
| `--pc-viewport-cursor-color`          | Color of the outline of the pixel under the cursor.                                               |
| `--pc-viewport-cursor-contrast-color` | Color of the second line of that outline, which keeps it visible on any color.                    |
| `--pc-viewport-dim-color`             | Veil over the pixels of the result that are not the highlighted palette entry (`highlightIndex`). |
| `--pc-viewport-divider-color`         | Color of the before/after divider.                                                                |
| `--pc-viewport-grid-result-color`     | Color of the output pixel grid drawn over the result.                                             |
| `--pc-viewport-grid-source-color`     | Color of the cell grid drawn over the source.                                                     |
| `--pc-viewport-toolbar-background`    | Background of the toolbar.                                                                        |


## Dependencies

### Used by

 - [pc-editor](../pc-editor)

### Depends on

- ds-toggle-group
- ds-toggle
- ds-trigger

### Graph
```mermaid
graph TD;
  pc-viewport --> ds-toggle-group
  pc-viewport --> ds-toggle
  pc-viewport --> ds-trigger
  pc-editor --> pc-viewport
  style pc-viewport fill:#f9f,stroke:#333,stroke-width:4px
```

----------------------------------------------


