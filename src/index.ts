// The entry of the package (`pixelclean`): the typings of the components. Register the components with the lazy loader
// (`pixelclean/loader`) or import them one by one (`pixelclean/components/pc-editor.js`): see the README.
export type * from './components';

// The engine off the main thread: see "Worker" in the README.
export * from './worker';

// The languages of the UI (`locale` and `messages` props of <pc-editor>, `registerLocale()`): see "Languages" in
// docs/integration.md.
export * from './i18n';

// The types of the public API of <pc-editor> (also exported by './components' above) and of the engine data it exchanges
// with the host: see docs/integration.md.
export type { PcApplyDetail, PcEditorMode, PcErrorCode, PcErrorDetail, PcErrorKind, PcImageInput, PcResultDetail, PcWorkerFactory } from './components/pc-editor/editor-api';
export type { HostPaletteInput } from './components/pc-palette/palette-model';
export type { EngineOptions, EngineOptionsInput, GridParams, PaletteEntry, PixelBuffer, ProcessResult, Rgb } from './engine';
