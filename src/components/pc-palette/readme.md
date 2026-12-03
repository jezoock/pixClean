# pc-palette



<!-- Auto Generated Below -->


## Overview

The palette of the result as a panel: where the palette comes from (the image, or a palette of the host or of a file),
how many colours it has, and one swatch per colour with its share of the image and its state (locked, recoloured,
added). A swatch can be recoloured (colour picker or hex), locked, deleted, reset or merged into another, and a colour
can be added; a colour that was deleted or merged can be brought back.

It holds no engine state: the editor gives it the engine options it owns (`settings`) and the `result` computed from
them, and applies the new settings it sends in `pcPaletteChange`. Hovering (or focusing) a swatch sends
`pcPaletteHighlight`, so that the view can show where the colour is used; `selectPicked()` selects the swatch of a pixel
picked in the view.

Keyboard: Tab reaches the grid of swatches; the arrow keys, Home and End move between swatches; Enter or Space selects
one (or, while merging, chooses the colour to merge into); Escape stops a merge (the first Escape only closes the bubble of
the swatch when it is shown: that is how ds-tooltip dismisses its message).

It renders in the light DOM like the rest of the editor, with no id of its own and no listener on the window or the
document.

## Properties

| Property   | Attribute | Description                                                                                       | Type                                              | Default                   |
| ---------- | --------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------- |
| `result`   | --        | What the engine made with `settings`: the palette to show (and the edits it could not apply).     | `ProcessResult \| undefined`                      | `undefined`               |
| `settings` | --        | The palette options of the engine: the colour budget, the source, the host colours and the edits. | `{ palette: PaletteOptions; maxColors: number; }` | `createPaletteSettings()` |


## Events

| Event                | Description                                                                                                       | Type                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `pcPaletteChange`    | The user changed the palette: the new settings to give to the engine.                                             | `CustomEvent<{ palette: PaletteOptions; maxColors: number; }>` |
| `pcPaletteHighlight` | The pointer or the focus is on a swatch (`id`), or left it (`null`): the view can show where that colour is used. | `CustomEvent<PaletteHighlightDetail>`                          |


## Methods

### `selectPicked(pick: PickedColor) => Promise<void>`

Selects the swatch of a pixel picked in the view (`pcPickColor`): the one of its palette index, or, for a pixel of the
source, the nearest in colour. A colour of the source that is not in the palette can then be added.

#### Parameters

| Name   | Type          | Description |
| ------ | ------------- | ----------- |
| `pick` | `PickedColor` |             |

#### Returns

Type: `Promise<void>`




## CSS Custom Properties

| Name                                | Description                                                                         |
| ----------------------------------- | ----------------------------------------------------------------------------------- |
| `--pc-palette-border-color`         | Border of the swatches, of the colour chips and of the inspector.                   |
| `--pc-palette-error-color`          | Color of the error messages (an unreadable palette file).                           |
| `--pc-palette-gap`                  | Space between the swatches, and between the elements of a section.                  |
| `--pc-palette-inspector-background` | Background of the inspector of the selected colour.                                 |
| `--pc-palette-mark-color`           | Color of the lock, pencil and plus marks on a swatch (over a light or dark swatch). |
| `--pc-palette-merge-color`          | Ring around the colour being merged into another, and the border of its message.    |
| `--pc-palette-muted-color`          | Color of the secondary texts (hints, usage, percentages).                           |
| `--pc-palette-radius`               | Corner radius of the swatches and of the inspector.                                 |
| `--pc-palette-selected-color`       | Ring around the selected swatch.                                                    |
| `--pc-palette-swatch-size`          | Smallest width of a swatch of the grid (the grid fits as many as the panel allows). |
| `--pc-palette-usage-color`          | Color of the usage bar at the foot of a swatch.                                     |


## Dependencies

### Used by

 - [pc-editor](../pc-editor)

### Depends on

- ds-select
- ds-trigger
- ds-toggle
- ds-range
- ds-tooltip
- ds-badge
- ds-field

### Graph
```mermaid
graph TD;
  pc-palette --> ds-select
  pc-palette --> ds-trigger
  pc-palette --> ds-toggle
  pc-palette --> ds-range
  pc-palette --> ds-tooltip
  pc-palette --> ds-badge
  pc-palette --> ds-field
  pc-editor --> pc-palette
  style pc-palette fill:#f9f,stroke:#333,stroke-width:4px
```

----------------------------------------------


