# Changelog

All notable changes to PixelClean are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The notes of a version are the body of its GitHub release: the release workflow (`.github/workflows/release.yml`) refuses a `v*` tag whose version has no `## [x.y.z]` section here.

## [Unreleased]

### Added

- **Dialogs**: a shared `Dialog` helper around `ds-modal` (`src/components/dialog/dialog.tsx`: title, message, fields, cancel and confirm buttons, a destructive look, Enter to confirm from a field) for the questions of the panels, with the focus handled by `ds-modal` (moved in, kept in, given back). No panel uses `window.prompt()` or `window.confirm()`. The theme skins `ds-modal`, `ds-icon` (`edit`, `delete`, `save`) and the `icon` and `danger` modifiers of `ds-trigger`.
- **Languages**: the whole UI is translatable, with French and English packs; English is the fallback of an unknown language and of a missing message. `<pc-editor>` has a `locale` prop (`'auto'`, the default, follows `navigator.languages`; `'fr'`, `'en'` or a registered language), reactive and passed to its panels, and sets `lang` on its element. A host adds or overrides a language for the page with `registerLocale(code, messages)` (also `unregisterLocale`, `availableLocales`, `resolveLocale`, `getTranslator`), or overrides messages of one editor with the `messages` prop. The catalog is typed (`PcMessageKey`, `PcMessages`, `Messages`): a missing key or a wrong placeholder fails the type check. Plurals use `Intl.PluralRules`, numbers `Intl.NumberFormat`. See "Languages" in docs/integration.md.
- `PcErrorDetail.code` (`PcErrorCode`): what went wrong, for a host that shows its own messages.
- A language switch on the demo pages.
- **Engine, multi-pass grid** (`grid.recompute: 'multipass'`): a second way to place the cells, for upscaled or resampled pixel art whose source pixels are not all the same size. Starting from the uniform grid, cell edges are moved onto the colour transitions of the source over several passes, so that no source pixel bleeds into a neighbouring cell. Two sub-modes: `lines` (irregular grid, one width per column and one height per row) and `cells` (each still-mixed cell adjusts its own edges). Options `grid.multipass.tolerance` (cleanliness criterion, default 0.95), `maxPasses` (default 6) and `extra` (`keep-all`, or `preserve-ratio`, which duplicates the widest columns or rows to keep the grid's ratio).
- **Engine**: `ProcessResult.grid` describes where the cells lie on the source (column and row boundaries, per-cell rectangles for `cells`, duplicated columns and rows, passes, mixed cells), in every mode, for drawing the grid overlay. In `source` output mode, cells of a multi-pass grid are rendered at their real source rectangles.

- **Grid panel, multi-pass UI**: a "Recalcul de la grille" choice (Uniforme / Multi-passes) in the "Grille & anti-mixels" panel; in multi-pass mode, the adaptation (irregular grid / free cells), the cleanliness tolerance (as a percentage), the maximum passes and the handling of extra pixels (keep all / preserve the ratio), each with a help tooltip in both languages, and a status line of the last result (passes, cells still mixed, grid size, inserted columns and rows).
- **Grid panel, "Pixel entier" / "Whole pixels"** switch (`grid.wholePixels`, off by default): the pixel size and offset fields take whole values (step 1, typed values rounded), current fractional values are rounded when it is switched on, and so are detections while it is on.
- **Viewport, real multi-pass geometry**: with a multi-pass result, the result is drawn on the real source span of each cell (`result.grid.xs`/`ys`, or the rectangles of free cells), the grid overlay draws those cells and tints the columns and rows inserted by `preserve-ratio` (`--pc-viewport-grid-inserted-color`), and hover, keyboard cursor and eyedropper map the pointer to the cells by binary search on `xs`/`ys`. A picked source pixel now carries the cell it falls in (`PickColorDetail.cell`), also shown in the status line.
- **Presets and persistence** include the `grid` group (recompute, its settings, whole pixels). Presets and settings stored before (options v6 and older) get the uniform grid and whole pixels off.
- **Worker**: `result.grid.cells` (an `Int32Array`) is transferred instead of copied.
- **End-to-end acceptance pass** of the standalone demo (`scripts/e2e/`): realistic fixtures (`make-fixtures.mjs`: a 48 x 48 sprite upscaled with source pixels of 6 to 8 px, blurred, noised and run through a JPEG-like pass, and a clean x8 one; checked in under `test/fixtures/e2e/`) and a Playwright driver (`run-e2e.mjs`) that goes through the editor in French and English, measures the multi-pass quality and the 512 x 512 timing, and saves the screenshots (`docs/screenshots/2.1.0/`). A browser test (`test/browser/demo.test.mjs`) builds the demo and checks its persistence and its language switch.
- **Multi-pass quality measurement**: `scripts/e2e/measure-multipass.mjs` (engine only, no browser) gives, for the e2e fixtures, every mode and tolerance, the grid size, the distance of its edges to the true ones, the share of cells with the right colour, the mixed cells (reported and recounted) and the 512 x 512 timing. `src/engine/multipass-fixtures.spec.ts` checks them.

- **Grid panel, multi-pass suggestion**: when the grid detection has a low confidence ("Image probablement pas en pixel art"), the panel adds a short message and a button "Essayer le mode multi-passes" / "Try multi-pass mode" that sets `grid.recompute` to `multipass` and shows its settings. It is not shown while the multi-pass mode is on.
- **Demos**: `demo/host.html` (and `src/host.html`) is in French and English, with the same language switch as the standalone demo; its words, its title and the `locale` of the filter follow it (`?locale=en` works too).

### Changed

- **Engine, multi-pass lines** (`grid.recompute: 'multipass'`, not released yet): the lines of each axis are now chosen together, by dynamic programming over the colour edges of the source, instead of moving, splitting and merging the uniform lines one by one. A pixel votes for the steepest colour step around it when the colours on both sides differ, so the blur fringe, noise and JPEG blocks no longer move lines or add false ones; columns are half a period to 1.5 periods wide, with a mild preference for widths near the period where the source shows no edge. Stretches without any edge (a transparent margin) get the fewest cells no wider than the widest real cell, evenly spaced. Each pass labels the pixels again and uses the period each axis shows, until a pass confirms the lines. On the e2e fixtures (source pixels of 6 to 8 px, blurred, noised, JPEG), the grid is 48 x 48 instead of 51 x 49 and its edges are within 2 px of the true ones (0.16 px on average), from any starting pixel size within about 10 %. Free cells move their edges onto the edges of their own band of pixels.
- **Engine, mixed cells** (`grid.multipass.tolerance` keeps its meaning: the share of a cell's pixels in its main colour): a near-identical colour (within two thirds of the metric's match threshold), an isolated mislabelled pixel and the blur fringe on the cell's outer ring (a pixel that is not the colour of the neighbouring cell) now count as the main colour, while a strip of the neighbouring source pixel still counts against the cell, even 1 px wide. The true geometry of the fixtures has no mixed cell any more (176 at 0.95 before), a grid shifted by 1 px still has hundreds. Main colours closer than half the match threshold are merged (a third before).
- **Engine, `preserve-ratio`** aims at the ratio of the source area the grid covers (it used the uniform grid's cell counts) and adds nothing when the grid already has it.
- **Presets**: the text buttons "Enregistrer sous…", "Renommer" and "Supprimer" are icon buttons (save as, rename, delete) on the line of the preset menu, each with an accessible name and a tooltip. Saving and renaming ask for the name in a dialog (a field, the refusals shown in it, Enter submits, Escape cancels) and deleting asks for a confirmation in a dialog. Rename and delete stay disabled for a built-in preset. The `grid.saveAs`, `grid.rename` and `grid.delete` messages are now the labels of those buttons; `grid.confirmDelete` is replaced by the `grid.*Title`, `grid.deleteMessage`, `grid.renameConfirm` and `grid.deleteConfirm` messages.
- **Palette**: the colour to add and the new value of a colour are asked in a dialog (hex field and colour picker that follow each other, the hex refusal shown in it); the inline hex field and picker of the inspector are replaced by a "Modifier…" button. Deleting a colour, resetting it and "Annuler toutes les modifications" ask for a confirmation. A new `palette.*` set of messages (fr and en) carries the texts.
- **Palette export moved**: the `.gpl`, `.hex` and `.pal` export is in the "Palette" panel, right below "Annuler toutes les modifications", and no longer in the "Export" accordion, which keeps the PNG export. `<pc-palette>` has a `basename` prop and emits the cancelable `pcExport` (which bubbles to `<pc-editor>`, as before); `pcExportSettingsChange` no longer has `paletteFormat`. `<pc-export-settings>.exportFile('gpl' | 'hex' | 'pal')` still works.
- **Engine options v7**: `grid.wholePixels` is added (`false`: the v6 behaviour). With `true`, `normalizeOptions` rounds `pixelSize` and the offsets to integers.
- **Editor history**: a step is keyed by the settings it changes, nested ones included (`grid.multipass.tolerance`), so two different settings of one group changed in quick succession are two steps.
- **Engine options v6**: the `grid` group is added. Older options are migrated by `normalizeOptions` to `recompute: 'uniform'`, which behaves exactly as before.
- **Editor**: the sidebar starts with the "Grille & anti-mixels" panel open and the "Palette" and "Export" panels closed.
- `pcError` messages are in the language of the editor (they were French).
- Percentages, the zoom label and the detection summary follow the language (`12,5 %` in French, `12.5%` in English).
- A palette file that cannot be imported throws a `PaletteImportError` with a `code`; the panel translates it.

- **Theme, switches**: the track of a `ds-toggle` switch is outlined (3:1 at least on the panel, also when disabled, and primary when checked), so a switch no longer looks like a lone knob with a gap before its label; it keeps its width in a flex row. New colours `input.track-border`; `track-disabled` and `knob-disabled` adjusted.
- **Demos**: the language bar of the demo pages is in the dark look of the editor.

### Removed

- **Editor**: the "Sprite de test" button of the standalone header. The sample sprite now only lives in the browser tests (`test/browser/sample-sprite.mjs`).

### Fixed

- **Palette, focus**: after adding a colour the focus is on the new swatch (it went to the first one, whose tooltip covered the "Ajouter une couleur" button); after editing a colour it is on the edited swatch; after deleting one it is on the swatch that takes its place, or on the Add button when none is left. The swatch that takes the focus from the code shows no tooltip.
- **Engine, `uncleanCells`** is counted on the final geometry, after `preserve-ratio` and with the labels of that geometry, so it is exactly what `countUncleanCells` recounts on `result.grid` (the status line showed 191 to 192 mixed cells where a recount found 246).
- **Demo**: the standalone demo did not set `persist`, so the last settings and the user presets were lost on reload (only the dev page remembered them). The demo editor now has `persist`.
- **Multi-pass, "Passes maximum" help**: the text said the value bounds the passes, but with free cells the status shows the passes of the irregular grid plus those of the cells (each step is bounded by the value: `6` can show `10 passes`). The help (fr, en) now says so.
- **Theme**: a collapsed sidebar panel showed the top of its content under its header. The padding of `.ds-panel__content-wrapper` kept that wrapper from collapsing to zero height; it now sits on the panel body inside it.

## [2.0.0] - 2026-12-08

Full rewrite of PixelClean as a reusable library: a pure engine and Stencil web components built on dot-stash, made to run as a filter inside a host pixel-art editor (web or Tauri 2) or as a standalone app.

### Added

- **Engine** (`pixelclean/engine`, DOM-free): the pixel art pipeline in modules: grid detection (`autoDetectGrid`), anti-mixel sampling, palette quantization, background removal to transparency, OKLab and redmean colour metrics, output size modes, palette formats and a PNG encoder.
- **Palette**: a host palette and user edits that stay stable across runs (set, lock, reset, merge, add and delete a colour).
- **Worker** (`pixelclean/worker`): `createEngineClient()` runs the engine in a Web Worker, with a promise API, last-request-wins cancellation per request type, `processDebounced`, transferred result buffers and an in-thread fallback (`engine.mode`).
- **Components**: `<pc-editor>` (light DOM, no shadow root) with `<pc-viewport>` (split view, zoom on the cursor, pan, grid overlay, eyedropper), `<pc-grid-settings>`, `<pc-export-settings>` (with import) and `<pc-palette>` (palette inspector).
- **Theme** (`pixelclean/themes/pixelclean`): the dark PixelClean theme, built on the dot-stash SCSS engine.
- **Pixel-perfect cleanup** (`cleanup.pixelPerfect`): removes doubled corners and stray steps from 1-px outlines.
- **Editor**: undo and redo, built-in and user presets, settings persisted in `localStorage` (or a host-provided storage), and controls for background removal, colour metric, output size and pixel-perfect cleanup.
- **Plugin API** of `<pc-editor>`: `standalone` and `plugin` modes, `image`, `hostPalette` and `options` props, `pcChange`, `pcResult`, `pcApply`, `pcCancel` and `pcError` events, `setImage()`, `getResult()`, `apply()` and `reset()` methods; the engine runs through the worker client. A standalone demo and a demo host page; integration guide in `docs/integration.md` (Tauri notes included).
- **Distribution**: a Stencil library (lazy loader, one standalone module per component, Stencil collection) with dot-stash as a peer dependency. The package is published as an archive built by `npm pack` and attached to a GitHub release; `npm run check:package` checks its contents.

### Changed

- The engine is a pure module set, separated from the DOM and canvas adapters.
- Versioned, JSON-serialisable options with migrations from earlier versions (`normalizeOptions`).

### Removed

- The former single-page Vite application (versions 1.0.x), replaced by the components and the demo pages.
