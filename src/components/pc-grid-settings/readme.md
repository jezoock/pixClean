# pc-grid-settings



<!-- Auto Generated Below -->


## Overview

The "Grille & anti-mixels" panel: auto-detection of the grid (with its result and confidence), pixel size, offset,
sampling mode, alpha threshold and despeckle. It only renders `options` and reports the changes as events: the editor
owns the state (`EngineOptions`) and sends it back down.

## Properties

| Property               | Attribute  | Description                                                                                       | Type                         | Default     |
| ---------------------- | ---------- | ------------------------------------------------------------------------------------------------- | ---------------------------- | ----------- |
| `detection`            | --         | Result of the last auto-detection, shown under the button (detected size and offset, confidence). | `GridDetection \| undefined` | `undefined` |
| `disabled`             | `disabled` | Disables the controls (no image to clean yet).                                                    | `boolean`                    | `false`     |
| `options` _(required)_ | --         | The options the panel shows (normalized `EngineOptions`).                                         | `EngineOptions`              | `undefined` |


## Events

| Event          | Description                                                                       | Type                                                                                                                       |
| -------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `pcAutoDetect` | The user asked for an auto-detection of the grid.                                 | `CustomEvent<void>`                                                                                                        |
| `pcGridChange` | A change of the grid and anti-mixel options: only the changed keys (`GridPatch`). | `CustomEvent<"alphaThreshold" \| "despeckle" \| "offsetX" \| "offsetY" \| "pixelSize" \| "samplingMode" \| EngineOptions>` |


## Dependencies

### Used by

 - [pc-editor](../pc-editor)

### Depends on

- ds-field
- ds-tooltip
- ds-trigger
- ds-select
- ds-range
- ds-toggle

### Graph
```mermaid
graph TD;
  pc-grid-settings --> ds-field
  pc-grid-settings --> ds-tooltip
  pc-grid-settings --> ds-trigger
  pc-grid-settings --> ds-select
  pc-grid-settings --> ds-range
  pc-grid-settings --> ds-toggle
  pc-editor --> pc-grid-settings
  style pc-grid-settings fill:#f9f,stroke:#333,stroke-width:4px
```

----------------------------------------------


