import { Component, Element, Event, Host, Prop, State, Watch, h } from '@stencil/core';
import type { EventEmitter } from '@stencil/core';
// The dot-stash components the editor renders: a side-effect import of their module makes them components of this
// library (Stencil compiles them from the dot-stash collection), defined with <pc-editor> by its defineCustomElement()
// and by the lazy loader. See "From another Stencil library" in the dot-stash README.
import 'dot-stash/components/ds-panel.js';
import 'dot-stash/components/ds-trigger.js';
import { SAMPLE_SPRITE_GRID, generateCorruptedSampleSprite } from '../../demo/sample-sprite';
import { autoDetectGrid, normalizeOptions, processPixelArt } from '../../engine';
import type { EngineOptions, GridDetection, GridParams, PixelBuffer, ProcessResult } from '../../engine';
import { createPaletteSettings, hostColorsFromInput, indexOfEntry, paletteSettingsOf, withHostColors } from '../pc-palette/palette-model';
import type { HostPaletteInput, PaletteSettings } from '../pc-palette/palette-model';
import type { PickColorDetail } from '../pc-viewport/pc-viewport';
import { canvasToPixelBuffer, fileToPixelBuffer } from '../pc-viewport/pixel-buffer';
import { dragHasFiles, firstImageFile, optionsForNewImage } from '../settings/import-state';
import { applyGridPatch, debounce, detectionToPatch } from '../settings/settings-state';
import type { GridPatch } from '../settings/settings-state';
import { COALESCE_MS, canRedo, canUndo, createHistory, historyShortcut, isTypingTarget, record, redo, undo } from '../history/history';
import type { History } from '../history/history';
import { PRESET_ERROR_LABELS, addPreset, allPresets, applyPreset, deletePreset, matchesPreset, presetOf, renamePreset } from '../presets/presets';
import type { Preset } from '../presets/presets';
import type { PresetRenameDetail } from '../pc-grid-settings/pc-grid-settings';
import { browserStorage, loadPresets, loadSettings, savePresets, saveSettings } from '../persistence/persistence';
import type { PcStorage } from '../persistence/persistence';

/** Delay before the engine runs again after a change of the options (a slider drag sends many). */
const RECOMPUTE_DELAY = 150;

/** Delay before the settings are written to the storage after a change (a slider drag sends many). */
const PERSIST_DELAY = 400;

/** A panel of the sidebar: its title, and the region its content (a sub-component of a later task) goes into. */
interface SidebarPanel {
  region: 'grid' | 'palette' | 'export';
  title: string;
}

const SIDEBAR_PANELS: readonly SidebarPanel[] = [
  { region: 'grid', title: 'Grille & anti-mixels' },
  { region: 'palette', title: 'Palette' },
  { region: 'export', title: 'Export' },
];

/**
 * The PixelClean editor: a header with the brand and the actions, a sidebar of settings panels and the view of the image.
 *
 * It renders in the light DOM, as the dot-stash components it uses: their skins are stylesheet rules on their classes,
 * their slots are emulated in the light DOM, and some find their elements with `document` queries. Its stylesheets (its
 * structure and the PixelClean theme) are scoped to `pc-editor`, and its design tokens are custom properties of the
 * element: nothing reaches the host page, and the host overrides any token on `pc-editor`.
 *
 * The view region shows the image in a `<pc-viewport>`: the test sprite or an imported image, cleaned by the engine with
 * the grid of the options. The "grid", "palette" and "export" panels hold `<pc-grid-settings>`, `<pc-palette>` and
 * `<pc-export-settings>`.
 *
 * The editor owns the `EngineOptions`: the panels get them as props and report changes as events. An image comes in by the
 * "Importer" button, by a paste or by a drop on the editor; the listeners are on the element itself and removed when it is
 * disconnected.
 */
@Component({
  tag: 'pc-editor',
  styleUrls: ['pc-editor.scss', '../../themes/pixelclean/index.scss'],
  shadow: false,
})
export class PcEditor {
  /**
   * Heading level of the titles of the sidebar panels (`aria-level`), to fit the outline of the host page: the editor
   * renders no heading element of its own.
   */
  @Prop() headingLevel: number = 2;

  /**
   * The palette of the host application, the default palette of the filter: hex strings (`'#ff0000'`), `[r, g, b]`
   * arrays or `{ id?, rgb }` objects (`id` is the host's identifier of the colour, given back by the engine). The user
   * can then switch to automatic colours, recolour, lock, delete, merge or add colours, and import a palette file.
   */
  @Prop() hostPalette?: HostPaletteInput[];

  /**
   * Remembers the last settings and the user presets in the storage, and restores them at load. The settings are those of
   * the presets: nothing that belongs to an image (grid, palette edits, background point). Off by default (the dev page
   * turns it on): a host decides what its component writes.
   */
  @Prop() persist: boolean = false;

  /**
   * Where `persist` writes: an object with `get(key)` and `set(key, value)` (synchronous or returning a promise), for a
   * host that has its own storage (a Tauri store, a database…). Without it, `localStorage` (when it is available).
   */
  @Prop() storage?: PcStorage;

  /** The engine options (the single source of truth of the settings): the panels show them and send changes as events. */
  @State() options: EngineOptions = normalizeOptions();
  @State() detection?: GridDetection;
  @State() source?: PixelBuffer;
  @State() grid?: GridParams;
  @State() result?: ProcessResult;
  @State() error?: string;
  @State() dragging = false;
  /** The palette entry the pointer or the focus is on in the palette panel: its pixels are highlighted in the view. */
  @State() highlightedColorId: string | null = null;
  /** The user presets (the built-in ones are in `presets.ts`). */
  @State() userPresets: Preset[] = [];
  /** The eyedropper of the view waits for the background colour. */
  @State() picking = false;
  /** Whether there is a step to undo / redo (the history itself is not state: it holds whole snapshots). */
  @State() undoable = false;
  @State() redoable = false;

  /** The options changed (grid settings, a new image): the detail is the normalized `EngineOptions`. */
  @Event() pcOptionsChange!: EventEmitter<EngineOptions>;

  @Element() host!: HTMLElement;

  private fileInput?: HTMLInputElement;
  private exportPanel?: HTMLPcExportSettingsElement;
  private paletteElement?: HTMLPcPaletteElement;
  private viewportElement?: HTMLPcViewportElement;
  private history: History<EngineOptions> = createHistory(this.options);
  /** The view mode to restore when the eyedropper is done (it shows the source meanwhile). */
  private viewModeBeforePick?: HTMLPcViewportElement['mode'];
  private settingsDirty = false;

  componentWillLoad() {
    // The host palette is the default source of the palette.
    this.options = normalizeOptions({ ...this.options, palette: createPaletteSettings(this.hostPalette).palette });
    this.history = createHistory(this.options);
    return this.restore();
  }

  /** The storage `persist` uses, or null. */
  private get store(): PcStorage | null {
    return this.persist ? (this.storage ?? browserStorage()) : null;
  }

  /** The last settings and the user presets from the storage. Never fails: what cannot be read is ignored. */
  private async restore() {
    const store = this.store;
    if (!store) return;
    const [settings, presets] = await Promise.all([loadSettings(store), loadPresets(store)]);
    this.userPresets = presets;
    if (settings) this.options = applyPreset(this.options, settings);
    this.history = createHistory(this.options);
  }

  private readonly persistLater = debounce(() => this.flushSettings(), PERSIST_DELAY);

  private flushSettings() {
    this.persistLater.cancel();
    const store = this.store;
    if (!store || !this.settingsDirty) return;
    this.settingsDirty = false;
    void saveSettings(store, presetOf(this.options));
  }

  private savePresetList(presets: Preset[]) {
    this.userPresets = presets;
    void savePresets(this.store, presets);
  }

  @Watch('hostPalette')
  onHostPaletteChange() {
    // The host's colours are not the user's change: they are not a step, and the older steps no longer fit them.
    this.setOptions(normalizeOptions({ ...this.options, ...withHostColors(paletteSettingsOf(this.options), hostColorsFromInput(this.hostPalette)) }), false);
    this.resetHistory();
    this.recompute();
  }

  /** Runs the engine on the current source and options; the ids of the previous palette are kept for the palette UI. */
  private recompute(keepIds = true) {
    this.recomputeLater.cancel();
    if (!this.source) return;
    const { pixelSize, offsetX, offsetY } = this.options;
    this.result = processPixelArt(this.source, this.options, { previousPalette: keepIds ? this.result?.palette : undefined });
    this.grid = { pixelSize, offsetX, offsetY };
  }

  private readonly recomputeLater = debounce(() => this.recompute(), RECOMPUTE_DELAY);

  /**
   * Makes `options` the options: emits the change, schedules the persistence and, unless `step` is false, records a step of
   * the history. Changes with the same `step` key in quick succession (a slider drag) are one step.
   */
  private setOptions(options: EngineOptions, step: string | null | false = null) {
    this.options = options;
    if (step !== false) this.syncHistory(record(this.history, options, Date.now(), step, { coalesceMs: COALESCE_MS }));
    this.settingsDirty = true;
    if (this.picking && options.background.mode !== 'point') this.stopPicking();
    this.persistLater();
    this.pcOptionsChange.emit(options);
  }

  private syncHistory(history: History<EngineOptions>) {
    this.history = history;
    this.undoable = canUndo(history);
    this.redoable = canRedo(history);
  }

  /** A new baseline: a new image, or options the host changed. */
  private resetHistory() {
    this.syncHistory(createHistory(this.options));
  }

  private applyHistory(history: History<EngineOptions>) {
    if (history === this.history) return;
    this.syncHistory(history);
    this.setOptions(history.present, false);
    this.recompute();
  }

  private readonly undoStep = () => this.applyHistory(undo(this.history));
  private readonly redoStep = () => this.applyHistory(redo(this.history));

  /** Shows an image: cleans it with the engine on its grid (detected unless given). */
  private load(source: PixelBuffer, known?: GridParams) {
    const detection = known ? undefined : autoDetectGrid(source);
    this.source = source;
    this.detection = detection;
    this.stopPicking();
    this.setOptions(applyGridPatch(optionsForNewImage(this.options), known ?? detectionToPatch(detection!)), false);
    // The steps before belong to the previous image (its grid, its palette edits).
    this.resetHistory();
    this.recompute(false);
    this.error = undefined;
  }

  private readonly loadSample = () => this.load(canvasToPixelBuffer(generateCorruptedSampleSprite()), { ...SAMPLE_SPRITE_GRID });

  private readonly onGridChange = (event: CustomEvent<GridPatch>) => {
    this.setOptions(applyGridPatch(this.options, event.detail), `grid:${Object.keys(event.detail).sort().join(',')}`);
    this.recomputeLater();
  };

  private readonly onOutputChange = (event: CustomEvent<Partial<EngineOptions['output']>>) => {
    this.setOptions(applyGridPatch(this.options, { output: event.detail }), `output:${Object.keys(event.detail).sort().join(',')}`);
    this.recomputeLater();
  };

  private readonly onPresetApply = (event: CustomEvent<string>) => {
    const preset = allPresets(this.userPresets).find(p => p.id === event.detail);
    if (!preset) return;
    this.setOptions(applyPreset(this.options, preset.options));
    this.recompute();
  };

  private readonly onPresetSave = (event: CustomEvent<string>) => {
    const verdict = addPreset(this.userPresets, event.detail, this.options);
    if (verdict.ok) this.savePresetList(verdict.presets);
    else this.error = PRESET_ERROR_LABELS[verdict.error];
  };

  private readonly onPresetRename = (event: CustomEvent<PresetRenameDetail>) => {
    const verdict = renamePreset(this.userPresets, event.detail.id, event.detail.name);
    if (verdict.ok) this.savePresetList(verdict.presets);
    else this.error = PRESET_ERROR_LABELS[verdict.error];
  };

  private readonly onPresetDelete = (event: CustomEvent<string>) => {
    const verdict = deletePreset(this.userPresets, event.detail);
    if (verdict.ok) this.savePresetList(verdict.presets);
  };

  /** The id of the preset the options match, for the menu of the grid panel. */
  private get currentPresetId(): string | null {
    return allPresets(this.userPresets).find(p => matchesPreset(this.options, p.options))?.id ?? null;
  }

  // The eyedropper picks the background point in the source image: the view shows the source until it is done.
  private readonly onBackgroundPick = (event: CustomEvent<boolean>) => {
    if (!event.detail) return this.stopPicking();
    if (!this.source || !this.viewportElement) return;
    this.picking = true;
    this.viewModeBeforePick ??= this.viewportElement.mode;
    this.viewportElement.mode = 'source';
  };

  private stopPicking() {
    this.picking = false;
    if (this.viewportElement && this.viewModeBeforePick) this.viewportElement.mode = this.viewModeBeforePick;
    this.viewModeBeforePick = undefined;
  }

  private readonly onPick = (event: CustomEvent<PickColorDetail>) => {
    if (!this.picking) {
      void this.paletteElement?.selectPicked(event.detail);
      return;
    }
    // Only a pixel of the source gives a point of the source.
    if (event.detail.target !== 'source') return;
    const { x, y } = event.detail;
    this.setOptions(applyGridPatch(this.options, { background: { mode: 'point', point: { x, y } } }));
    this.stopPicking();
    this.recompute();
  };

  private readonly onPaletteChange = (event: CustomEvent<PaletteSettings>) => {
    const next = normalizeOptions({ ...this.options, ...event.detail });
    // The colour budget is a slider: its changes in a drag are one step.
    const onlyBudget = next.maxColors !== this.options.maxColors && JSON.stringify(next.palette) === JSON.stringify(this.options.palette);
    this.setOptions(next, onlyBudget ? 'palette:maxColors' : null);
    this.recompute();
  };

  private readonly onAutoDetect = () => {
    if (!this.source) return;
    this.detection = autoDetectGrid(this.source);
    this.setOptions(applyGridPatch(this.options, detectionToPatch(this.detection)));
    this.recompute();
  };

  // The keyboard shortcuts are for the editor only: the listener is on the element, not on the window.
  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === 'Escape' && this.picking) {
      event.preventDefault();
      this.stopPicking();
      return;
    }
    const action = historyShortcut(event);
    // In a text field, Ctrl+Z is the field's own.
    if (!action || isTypingTarget(event.target as HTMLElement | null)) return;
    event.preventDefault();
    if (action === 'undo') this.undoStep();
    else this.redoStep();
  };

  private async importImage(file: File) {
    try {
      this.load(await fileToPixelBuffer(file));
    } catch {
      this.error = `Impossible de lire « ${file.name} » : ce n’est pas une image.`;
    }
  }

  private readonly importFile = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    // So that the same file can be chosen again.
    input.value = '';
    if (file) await this.importImage(file);
  };

  private readonly onPaste = (event: ClipboardEvent) => {
    const file = firstImageFile(event.clipboardData?.files);
    if (!file) return;
    event.preventDefault();
    void this.importImage(file);
  };

  private readonly onDragOver = (event: DragEvent) => {
    if (!dragHasFiles(event.dataTransfer?.types)) return;
    // Allows the drop.
    event.preventDefault();
    this.dragging = true;
  };

  private readonly onDragLeave = (event: DragEvent) => {
    // Leaving a child fires a dragleave too: only leaving the editor itself ends the drag.
    if (!event.relatedTarget || !this.host.contains(event.relatedTarget as Node)) this.dragging = false;
  };

  private readonly onDrop = (event: DragEvent) => {
    this.dragging = false;
    if (!dragHasFiles(event.dataTransfer?.types)) return;
    event.preventDefault();
    const file = firstImageFile(event.dataTransfer?.files);
    if (file) void this.importImage(file);
    else this.error = 'Ce fichier n’est pas une image.';
  };

  // Paste and drop listeners live on the element itself (not on window or document), so they only see what happens in the
  // editor, and they go away with it.
  connectedCallback() {
    this.host.addEventListener('paste', this.onPaste);
    this.host.addEventListener('dragover', this.onDragOver);
    this.host.addEventListener('dragleave', this.onDragLeave);
    this.host.addEventListener('drop', this.onDrop);
    this.host.addEventListener('keydown', this.onKeyDown);
  }

  disconnectedCallback() {
    this.host.removeEventListener('paste', this.onPaste);
    this.host.removeEventListener('dragover', this.onDragOver);
    this.host.removeEventListener('dragleave', this.onDragLeave);
    this.host.removeEventListener('drop', this.onDrop);
    this.host.removeEventListener('keydown', this.onKeyDown);
    this.recomputeLater.cancel();
    this.flushSettings();
  }

  /** The content of a panel. */
  private renderPanel(region: SidebarPanel['region']) {
    if (region === 'grid') {
      return (
        <pc-grid-settings
          options={this.options}
          detection={this.detection}
          disabled={!this.source}
          presets={allPresets(this.userPresets)}
          presetId={this.currentPresetId}
          picking={this.picking}
          onPcGridChange={this.onGridChange}
          onPcAutoDetect={this.onAutoDetect}
          onPcPresetApply={this.onPresetApply}
          onPcPresetSave={this.onPresetSave}
          onPcPresetRename={this.onPresetRename}
          onPcPresetDelete={this.onPresetDelete}
          onPcBackgroundPick={this.onBackgroundPick}
        ></pc-grid-settings>
      );
    }
    if (region === 'export') {
      return (
        <pc-export-settings
          result={this.result}
          output={this.options.output}
          onPcOutputChange={this.onOutputChange}
          ref={element => (this.exportPanel = element)}
        ></pc-export-settings>
      );
    }
    return (
      <pc-palette
        ref={element => (this.paletteElement = element)}
        settings={paletteSettingsOf(this.options)}
        result={this.result}
        onPcPaletteChange={this.onPaletteChange}
        onPcPaletteHighlight={event => (this.highlightedColorId = event.detail.id)}
      ></pc-palette>
    );
  }

  render() {
    return (
      <Host class={{ 'pc-editor': true, '--dragging': this.dragging }} tabindex="-1">
        <header class="pc-editor__header">
          <div class="pc-editor__brand">
            <span class="pc-editor__logo" aria-hidden="true"></span>
            <span class="pc-editor__title">PixelClean</span>
          </div>
          <div class="pc-editor__actions" data-region="actions">
            <input
              class="pc-editor__file"
              type="file"
              accept="image/*"
              hidden
              aria-label="Importer une image"
              ref={element => (this.fileInput = element)}
              onChange={this.importFile}
            />
            <ds-trigger type="button" mods="stl-2,sm" onClick={() => this.fileInput?.click()}>
              Importer
            </ds-trigger>
            <ds-trigger type="button" mods="stl-3,sm" label="Annuler (Ctrl+Z)" disabled={!this.undoable} onClick={this.undoStep}>
              Annuler
            </ds-trigger>
            <ds-trigger type="button" mods="stl-3,sm" label="Rétablir (Ctrl+Maj+Z)" disabled={!this.redoable} onClick={this.redoStep}>
              Rétablir
            </ds-trigger>
            <ds-trigger type="button" mods="stl-3,sm" onClick={this.loadSample}>
              Sprite de test
            </ds-trigger>
            <ds-trigger type="button" mods="stl-1,sm" disabled={!this.result} onClick={() => void this.exportPanel?.exportFile('png')}>
              Exporter PNG
            </ds-trigger>
          </div>
        </header>

        <div class="pc-editor__workspace">
          <aside class="pc-editor__sidebar" aria-label="Réglages">
            {SIDEBAR_PANELS.map(panel => (
              <ds-panel key={panel.region} type="collapsible" level={this.headingLevel} expanded>
                <span slot="title">{panel.title}</span>
                <div class="pc-editor__panel-body" data-region={panel.region}>
                  {this.renderPanel(panel.region)}
                </div>
              </ds-panel>
            ))}
          </aside>

          <section class="pc-editor__view" data-region="view" aria-label="Vue de l'image">
            <pc-viewport
              ref={element => (this.viewportElement = element)}
              source={this.source}
              result={this.result}
              grid={this.grid}
              highlightIndex={indexOfEntry(this.result, this.highlightedColorId)}
              onPcPickColor={this.onPick}
            ></pc-viewport>
            {this.dragging && <div class="pc-editor__drop">Déposez l’image ici</div>}
            {this.error && (
              <p class="pc-editor__error" role="alert">
                {this.error}
              </p>
            )}
          </section>
        </div>
      </Host>
    );
  }
}
