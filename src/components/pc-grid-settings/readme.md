# pc-grid-settings



<!-- Auto Generated Below -->


## Overview

The "Grille & anti-mixels" panel: presets, auto-detection of the grid (with its result and confidence), pixel size,
offset, sampling mode, colour metric, alpha threshold, despeckle and background removal (mode, tolerance, connected or
global, colours or a point picked with the eyedropper of the view). It only renders `options` and reports the changes as
events: the editor owns the state (`EngineOptions`, the presets) and sends it back down.

## Properties

| Property               | Attribute   | Description                                                                                       | Type                         | Default           |
| ---------------------- | ----------- | ------------------------------------------------------------------------------------------------- | ---------------------------- | ----------------- |
| `detection`            | --          | Result of the last auto-detection, shown under the button (detected size and offset, confidence). | `GridDetection \| undefined` | `undefined`       |
| `disabled`             | `disabled`  | Disables the controls (no image to clean yet).                                                    | `boolean`                    | `false`           |
| `options` _(required)_ | --          | The options the panel shows (normalized `EngineOptions`).                                         | `EngineOptions`              | `undefined`       |
| `picking`              | `picking`   | The eyedropper of the view is waiting for the user to click the background colour.                | `boolean`                    | `false`           |
| `presetId`             | `preset-id` | The id of the preset whose settings the options have now, or null (shown as "Personnalisé").      | `null \| string`             | `null`            |
| `presets`              | --          | The presets of the menu: the built-in ones first, then the user's (`id`, `name`).                 | `readonly Preset[]`          | `BUILTIN_PRESETS` |


## Events

| Event              | Description                                                                                   | Type                                                                                                                                                                                                                                                                                                          |
| ------------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pcAutoDetect`     | The user asked for an auto-detection of the grid.                                             | `CustomEvent<void>`                                                                                                                                                                                                                                                                                           |
| `pcBackgroundPick` | The user starts (`true`) or cancels (`false`) picking the background point in the view.       | `CustomEvent<boolean>`                                                                                                                                                                                                                                                                                        |
| `pcGridChange`     | A change of the grid, anti-mixel and background options: only the changed keys (`GridPatch`). | `CustomEvent<Partial<Pick<EngineOptions, "pixelSize" \| "offsetX" \| "offsetY" \| "samplingMode" \| "alphaThreshold" \| "despeckle" \| "metric">> & { background?: Partial<BackgroundOptions> \| undefined; output?: Partial<OutputOptions> \| undefined; cleanup?: Partial<CleanupOptions> \| undefined; }>` |
| `pcPresetApply`    | The user chose a preset: the detail is its id.                                                | `CustomEvent<string>`                                                                                                                                                                                                                                                                                         |
| `pcPresetDelete`   | The user deleted a user preset: the detail is its id.                                         | `CustomEvent<string>`                                                                                                                                                                                                                                                                                         |
| `pcPresetRename`   | The user renamed a user preset.                                                               | `CustomEvent<PresetRenameDetail>`                                                                                                                                                                                                                                                                             |
| `pcPresetSave`     | The user saves the current settings as a new preset: the detail is the name.                  | `CustomEvent<string>`                                                                                                                                                                                                                                                                                         |


## Dependencies

### Used by

 - [pc-editor](../pc-editor)

### Depends on

- ds-select
- ds-field
- ds-trigger
- ds-range
- ds-toggle
- ds-tooltip

### Graph
```mermaid
graph TD;
  pc-grid-settings --> ds-select
  pc-grid-settings --> ds-field
  pc-grid-settings --> ds-trigger
  pc-grid-settings --> ds-range
  pc-grid-settings --> ds-toggle
  pc-grid-settings --> ds-tooltip
  pc-editor --> pc-grid-settings
  style pc-grid-settings fill:#f9f,stroke:#333,stroke-width:4px
```

----------------------------------------------


