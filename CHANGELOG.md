# Changelog

All notable changes to PixelClean are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The notes of a version are the body of its GitHub release: the release workflow (`.github/workflows/release.yml`) refuses a `v*` tag whose version has no `## [x.y.z]` section here.

## [Unreleased]

### Added

- **Engine** (`pixelclean/engine`, DOM-free): the pixel art pipeline in modules: grid detection (`autoDetectGrid`), anti-mixel sampling, palette quantization, background removal to transparency, OKLab and redmean colour metrics, output size modes, palette formats and a PNG encoder.
- **Palette**: a host palette and user edits that stay stable across runs (set, lock, reset, merge, add and delete a colour).
- **Worker** (`pixelclean/worker`): `createEngineClient()` runs the engine in a Web Worker, with a promise API, last-request-wins cancellation per request type, `processDebounced`, transferred result buffers and an in-thread fallback (`engine.mode`).
- **Components**: `<pc-editor>` (light DOM, no shadow root) with `<pc-viewport>` (split view, zoom on the cursor, pan, grid overlay, eyedropper), `<pc-grid-settings>`, `<pc-export-settings>` (with import) and `<pc-palette>` (palette inspector).
- **Theme** (`pixelclean/themes/pixelclean`): the dark PixelClean theme, built on the dot-stash SCSS engine.
- **Distribution**: a Stencil library (lazy loader, one standalone module per component, Stencil collection) with dot-stash as a peer dependency. The package is published as an archive built by `npm pack` and attached to a GitHub release; `npm run check:package` checks its contents.

### Changed

- The engine is a pure module set, separated from the DOM and canvas adapters.
