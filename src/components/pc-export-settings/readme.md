# pc-export-settings



<!-- Auto Generated Below -->


## Overview

The "Export" panel: scale factor, indexed or RGBA PNG, palette file format. A click on an export button builds the
file with the engine encoders and emits `pcExport`; the standalone demo downloads it (a Blob and an anchor) unless the
host cancels the event (`preventDefault()`) to take the file itself.

## Properties

| Property   | Attribute  | Description                                                                                       | Type                         | Default        |
| ---------- | ---------- | ------------------------------------------------------------------------------------------------- | ---------------------------- | -------------- |
| `basename` | `basename` | Base name of the exported files, without extension.                                               | `string`                     | `'pixelclean'` |
| `result`   | --         | The engine result to export (the palette as edited). Without it, the export buttons are disabled. | `ProcessResult \| undefined` | `undefined`    |


## Events

| Event                    | Description                                                                                                                                                                      | Type                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `pcExport`               | An export is ready: the detail is the file (`kind`, `filename`, `mime`, `data`, `blob`). Cancelable: when the host calls `preventDefault()`, the component does not download it. | `CustomEvent<ExportFile>`           |
| `pcExportSettingsChange` | A change of the export settings.                                                                                                                                                 | `CustomEvent<ExportSettingsDetail>` |


## Methods

### `exportFile(kind: ExportKind) => Promise<void>`

Exports `kind` (`png`, or a palette format) with the current settings, as the buttons do.

#### Parameters

| Name   | Type                     | Description |
| ------ | ------------------------ | ----------- |
| `kind` | `PaletteFormat \| "png"` |             |

#### Returns

Type: `Promise<void>`




## Dependencies

### Used by

 - [pc-editor](../pc-editor)

### Depends on

- ds-field
- ds-toggle-group
- ds-toggle
- ds-trigger
- ds-select

### Graph
```mermaid
graph TD;
  pc-export-settings --> ds-field
  pc-export-settings --> ds-toggle-group
  pc-export-settings --> ds-toggle
  pc-export-settings --> ds-trigger
  pc-export-settings --> ds-select
  pc-editor --> pc-export-settings
  style pc-export-settings fill:#f9f,stroke:#333,stroke-width:4px
```

----------------------------------------------


