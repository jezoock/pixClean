# pc-editor



<!-- Auto Generated Below -->


## Overview

The PixelClean editor: a header with the brand and the actions, a sidebar of settings panels and the view of the image.

It renders in the light DOM, as the dot-stash components it uses: their skins are stylesheet rules on their classes,
their slots are emulated in the light DOM, and some find their elements with `document` queries. Its stylesheets (its
structure and the PixelClean theme) are scoped to `pc-editor`, and its design tokens are custom properties of the
element: nothing reaches the host page, and the host overrides any token on `pc-editor`.

The view region shows the image in a `<pc-viewport>`: the test sprite or an imported image, cleaned by the engine with
the detected grid. The panels (`data-region="grid"`, `"palette"`, `"export"`) are empty for now: later tasks fill them
with sub-components.

## Properties

| Property       | Attribute       | Description                                                                                                                                              | Type     | Default |
| -------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------- |
| `headingLevel` | `heading-level` | Heading level of the titles of the sidebar panels (`aria-level`), to fit the outline of the host page: the editor renders no heading element of its own. | `number` | `2`     |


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

- ds-trigger
- ds-panel
- [pc-viewport](../pc-viewport)

### Graph
```mermaid
graph TD;
  pc-editor --> ds-trigger
  pc-editor --> ds-panel
  pc-editor --> pc-viewport
  pc-viewport --> ds-toggle-group
  pc-viewport --> ds-toggle
  pc-viewport --> ds-trigger
  style pc-editor fill:#f9f,stroke:#333,stroke-width:4px
```

----------------------------------------------


