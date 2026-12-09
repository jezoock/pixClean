import { Component, Element, Event, Host, Method, Prop, State, Watch, forceUpdate, h } from '@stencil/core';
import type { EventEmitter } from '@stencil/core';
// The dot-stash components the editor renders: a side-effect import of their module makes them components of this
// library (Stencil compiles them from the dot-stash collection), defined with <pc-editor> by its defineCustomElement()
// and by the lazy loader. See "From another Stencil library" in the dot-stash README.
import 'dot-stash/components/ds-loader.js';
import 'dot-stash/components/ds-panel.js';
import 'dot-stash/components/ds-toaster.js';
import 'dot-stash/components/ds-trigger.js';
import { SAMPLE_SPRITE_GRID, generateCorruptedSampleSprite } from '../../demo/sample-sprite';
import { normalizeOptions } from '../../engine';
import type { EngineOptions, EngineOptionsInput, GridDetection, GridParams, PixelBuffer, ProcessResult } from '../../engine';
import { createEngineClient, isAbortError } from '../../worker/client';
import type { EngineClient, WorkerLike } from '../../worker/client';
import { getTranslator, onLocalesChange } from '../../i18n';
import type { PcLocale, PcMessageKey, PcMessages, PcTranslator } from '../../i18n';
import { hostColorsFromInput, indexOfEntry, paletteSettingsOf, withHostColors } from '../pc-palette/palette-model';
import type { HostPaletteInput, PaletteSettings } from '../pc-palette/palette-model';
import type { PickColorDetail } from '../pc-viewport/pc-viewport';
import { canvasToPixelBuffer } from '../pc-viewport/pixel-buffer';
import { dragHasFiles, firstImageFile, optionsForNewImage } from '../settings/import-state';
import { applyGridPatch, debounce, detectionToPatch } from '../settings/settings-state';
import type { GridPatch } from '../settings/settings-state';
import { COALESCE_MS, canRedo, canUndo, createHistory, historyShortcut, isTypingTarget, record, redo, undo } from '../history/history';
import type { History } from '../history/history';
import { addPreset, allPresets, applyPreset, deletePreset, matchesPreset, presetErrorMessage, presetOf, renamePreset } from '../presets/presets';
import type { Preset, PresetError } from '../presets/presets';
import type { PresetRenameDetail } from '../pc-grid-settings/pc-grid-settings';
import { browserStorage, loadPresets, loadSettings, savePresets, saveSettings } from '../persistence/persistence';
import type { PcStorage } from '../persistence/persistence';
import type { PcApplyDetail, PcEditorMode, PcErrorCode, PcErrorDetail, PcErrorKind, PcImageInput, PcResultDetail, PcWorkerFactory } from './editor-api';
import { applyDetail, gridOfInput, initialOptions, resultDetail, sameOptions } from './editor-state';
import { describeImageInput, toPixelBuffer } from './image-input';

/** Delay before the engine runs again after a change of the options (a slider drag sends many). */
const RECOMPUTE_DELAY = 150;

/** Delay before the settings are written to the storage after a change (a slider drag sends many). */
const PERSIST_DELAY = 400;

/** Delay before `pcResult` is emitted: a host that previews the result gets the last of a burst of results only. */
const RESULT_EVENT_DELAY = 200;

/** How long an error toast stays (the countdown pauses while the pointer or the focus is on it). */
const TOAST_DELAY = 8000;

/** A panel of the sidebar: the region its content goes into, and the message of its title. */
interface SidebarPanel {
  region: 'grid' | 'palette' | 'export';
  title: Extract<PcMessageKey, `editor.panel.${string}`>;
}

const SIDEBAR_PANELS: readonly SidebarPanel[] = [
  { region: 'grid', title: 'editor.panel.grid' },
  { region: 'palette', title: 'editor.panel.palette' },
  { region: 'export', title: 'editor.panel.export' },
];

/**
 * The PixelClean editor: a header with the brand and the actions, a sidebar of settings panels and the view of the image.
 * It works standalone (the demo app: import, test sprite, PNG download) and as a filter plugin of a host editor
 * (`mode="plugin"`): the host gives an image (`image`, `setImage()`) and its palette (`hostPalette`), the user tweaks
 * the settings, and the host takes the result back (`pcApply`, or `apply()`), or the user cancels (`pcCancel`).
 *
 * It renders in the light DOM, as the dot-stash components it uses: their skins are stylesheet rules on their classes,
 * their slots are emulated in the light DOM, and some find their elements with `document` queries. Its stylesheets (its
 * structure and the PixelClean theme) are scoped to `pc-editor`, and its design tokens are custom properties of the
 * element: nothing reaches the host page, and the host overrides any token on `pc-editor`.
 *
 * The view region shows the image in a `<pc-viewport>`, cleaned by the engine with the grid of the options. The "grid",
 * "palette" and "export" panels hold `<pc-grid-settings>`, `<pc-palette>` and `<pc-export-settings>`.
 *
 * The engine runs off the main thread, in a Web Worker (`createEngineClient`): the latest request wins, a `ds-loader`
 * shows while it computes, and an error is shown in a `ds-toaster` and sent as `pcError`. Without a usable worker, the
 * engine runs in the main thread, with the same results.
 *
 * The editor owns the `EngineOptions`: the panels get them as props and report changes as events, and the host follows
 * them with `pcChange` (and may set them with `options`). In standalone mode, an image also comes in by the "Importer"
 * button, by a paste or by a drop on the editor; the listeners are on the element itself and removed when it is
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
   * `standalone` (default): the demo app, with the "Importer", "Sprite de test" and "Exporter PNG" actions, paste and
   * drop. `plugin`: inside a host editor, which gives the image: those actions are replaced by "Annuler" (`pcCancel`) and
   * "Appliquer" (`pcApply`).
   */
  @Prop({ reflect: true }) mode: PcEditorMode = 'standalone';

  /**
   * The image to clean: a `PixelBuffer` or `ImageData`, an `HTMLImageElement`, `HTMLCanvasElement` or `ImageBitmap`, a
   * `Blob`/`File`, or a URL (see `PcImageInput`). It is copied or decoded, and its grid detected unless `options` gives
   * one. Same as `setImage()`.
   */
  @Prop() image?: PcImageInput;

  /**
   * The palette of the host application, the default palette of the filter: hex strings (`'#ff0000'`), `[r, g, b]`
   * arrays or `{ id?, rgb }` objects (`id` is the host's identifier of the colour, given back by the engine). The user
   * can then switch to automatic colours, recolour, lock, delete, merge or add colours, and import a palette file.
   */
  @Prop() hostPalette?: HostPaletteInput[];

  /**
   * Engine options to start from (`EngineOptionsInput`: any subset, normalized), e.g. the `options` of an earlier
   * `pcApply`. Two-way: the editor sends its options with `pcChange`; giving them back here changes nothing. A
   * `pixelSize` here is applied to the next image instead of the grid detection.
   */
  @Prop() options?: EngineOptionsInput;

  /**
   * Remembers the last settings and the user presets in the storage, and restores them at load (unless the host gives
   * `options`). The settings are those of the presets: nothing that belongs to an image (grid, palette edits, background
   * point). Off by default (the dev page turns it on): a host decides what its component writes.
   */
  @Prop() persist: boolean = false;

  /**
   * Where `persist` writes: an object with `get(key)` and `set(key, value)` (synchronous or returning a promise), for a
   * host that has its own storage (a Tauri store, a database…). Without it, `localStorage` (when it is available).
   */
  @Prop() storage?: PcStorage;

  /** URL of the engine worker script (module), e.g. `pixelclean/worker?url` with Vite, or an asset URL in Tauri. */
  @Prop() workerUrl?: string;

  /** Builds the engine worker (wins over `workerUrl`): a worker of the host's bundle, a worker from a Blob… */
  @Prop() workerFactory?: PcWorkerFactory;

  /**
   * The language of the UI: `'auto'` (default: the first language of the browser that the editor knows, `navigator.languages`),
   * `'fr'`, `'en'`, or a language registered with `registerLocale()`. A regional tag (`'fr-CA'`) takes its base language;
   * an unknown one, English. Changing it renders the editor again in that language; the editor sets its `lang` attribute.
   */
  @Prop() locale: PcLocale = 'auto';

  /**
   * Messages over those of the language, for this editor only: any subset of the catalog (`PcMessages`, keys of
   * `enMessages`), e.g. `{ 'editor.apply': 'Use' }`. Give a new object to change them.
   */
  @Prop() messages?: PcMessages;

  /** The engine options (the single source of truth of the settings): the panels show them and send changes as events. */
  @State() engineOptions: EngineOptions = normalizeOptions();
  @State() detection?: GridDetection;
  @State() source?: PixelBuffer;
  @State() grid?: GridParams;
  @State() result?: ProcessResult;
  @State() dragging = false;
  /** The engine is working (a detection or a computation): the view shows a `ds-loader`. */
  @State() computing = false;
  /** The messages of the toaster (errors). */
  @State() toasts: string[] = [];
  /** The palette entry the pointer or the focus is on in the palette panel: its pixels are highlighted in the view. */
  @State() highlightedColorId: string | null = null;
  /** The user presets (the built-in ones are in `presets.ts`). */
  @State() userPresets: Preset[] = [];
  /** The eyedropper of the view waits for the background colour. */
  @State() picking = false;
  /** Whether there is a step to undo / redo (the history itself is not state: it holds whole snapshots). */
  @State() undoable = false;
  @State() redoable = false;

  /** The options changed (settings, palette, a new image, `reset()`): the detail is the normalized `EngineOptions`. */
  @Event() pcChange!: EventEmitter<EngineOptions>;

  /** Same as `pcChange` (its former name, kept for compatibility). */
  @Event() pcOptionsChange!: EventEmitter<EngineOptions>;

  /** A new result of the engine, debounced (the last of a burst): the `ProcessResult`, its image and its options. */
  @Event() pcResult!: EventEmitter<PcResultDetail>;

  /** "Apply" (or `apply()`): the final image, its indices and palette, and the options. */
  @Event() pcApply!: EventEmitter<PcApplyDetail>;

  /** "Cancel": the user gives up; the host closes the editor. */
  @Event() pcCancel!: EventEmitter<void>;

  /** An image could not be read, or the engine failed. The message is also shown in a toast. */
  @Event() pcError!: EventEmitter<PcErrorDetail>;

  @Element() host!: HTMLElement;

  private fileInput?: HTMLInputElement;
  private exportPanel?: HTMLPcExportSettingsElement;
  private paletteElement?: HTMLPcPaletteElement;
  private toaster?: HTMLDsToasterElement;
  private viewportElement?: HTMLPcViewportElement;
  private history: History<EngineOptions> = createHistory(this.engineOptions);
  /** The view mode to restore when the eyedropper is done (it shows the source meanwhile). */
  private viewModeBeforePick?: HTMLPcViewportElement['mode'];
  private settingsDirty = false;

  private client?: EngineClient;
  /** The options of `result`. */
  private resultOptions?: EngineOptions;
  /** A grid given by the host in `options`, for the next image. */
  private pendingGrid?: GridParams;
  /** Sequence numbers: a newer image or computation makes the answers of the older ones stale. */
  private imageSeq = 0;
  private computeSeq = 0;
  private recomputeScheduled = false;
  /** Pending engine work, and who waits for its end (`getResult()`, `apply()`). */
  private work = 0;
  private idleWaiters: (() => void)[] = [];
  private stopLocales?: () => void;

  /** The messages of the current language. */
  private get tr(): PcTranslator {
    return getTranslator(this.locale, this.messages);
  }

  componentWillLoad() {
    // The host palette is the default source of the palette.
    this.engineOptions = initialOptions(this.options, this.hostPalette);
    this.pendingGrid = gridOfInput(this.options);
    this.history = createHistory(this.engineOptions);
    if (this.image) this.loadImageProp();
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
    // The options the host gives win over the remembered ones.
    if (settings && !this.options) this.engineOptions = applyPreset(this.engineOptions, settings);
    this.history = createHistory(this.engineOptions);
  }

  private readonly persistLater = debounce(() => this.flushSettings(), PERSIST_DELAY);

  private flushSettings() {
    this.persistLater.cancel();
    const store = this.store;
    if (!store || !this.settingsDirty) return;
    this.settingsDirty = false;
    void saveSettings(store, presetOf(this.engineOptions));
  }

  private savePresetList(presets: Preset[]) {
    this.userPresets = presets;
    void savePresets(this.store, presets);
  }

  @Watch('hostPalette')
  onHostPaletteChange() {
    // The host's colours are not the user's change: they are not a step, and the older steps no longer fit them.
    this.setOptions(normalizeOptions({ ...this.engineOptions, ...withHostColors(paletteSettingsOf(this.engineOptions), hostColorsFromInput(this.hostPalette)) }), false);
    this.resetHistory();
    void this.recompute();
  }

  @Watch('options')
  onOptionsChange() {
    const next = initialOptions(this.options, this.hostPalette);
    // A host that gives back the options of `pcChange` (two-way binding) changes nothing.
    if (sameOptions(next, this.engineOptions)) return;
    this.engineOptions = next;
    this.resetHistory();
    this.pendingGrid = this.source ? undefined : gridOfInput(this.options);
    void this.recompute();
  }

  @Watch('image')
  onImageChange() {
    this.loadImageProp();
  }

  @Watch('workerUrl')
  @Watch('workerFactory')
  onWorkerChange() {
    this.client?.terminate();
    this.client = undefined;
    this.ensureClient();
    void this.recompute();
  }

  /**
   * Shows an image (see `PcImageInput`): reads it, detects its grid (unless `options` gives one) and cleans it. Resolves
   * once the first result is computed; rejects when the image can not be read (after `pcError`).
   */
  @Method() async setImage(image: PcImageInput): Promise<void> {
    const seq = ++this.imageSeq;
    let source: PixelBuffer;
    try {
      source = await toPixelBuffer(image);
    } catch (error) {
      if (seq === this.imageSeq) {
        const name = describeImageInput(image);
        this.fail('image', 'image-read', name ? this.tr.t('error.imageReadNamed', { name }) : this.tr.t('error.imageRead'), error);
      }
      throw error;
    }
    if (seq !== this.imageSeq) return;
    await this.load(source, seq);
  }

  /** The current result, once the pending work is done: the `pcResult` detail, or `undefined` without an image. */
  @Method() async getResult(): Promise<PcResultDetail | undefined> {
    await this.whenIdle();
    return this.result && this.resultOptions ? resultDetail(this.result, this.resultOptions) : undefined;
  }

  /**
   * Applies the result, as the "Apply" button: waits for the pending work, emits `pcApply` and returns its detail
   * (`undefined` without an image: nothing is emitted).
   */
  @Method() async apply(): Promise<PcApplyDetail | undefined> {
    await this.whenIdle();
    if (!this.result || !this.resultOptions) return undefined;
    const detail = applyDetail(this.result, this.resultOptions);
    this.pcApply.emit(detail);
    return detail;
  }

  /**
   * Back to the starting settings: the `options` and `hostPalette` of the host (the palette edits are dropped), and the
   * grid of `options` or a new detection. Emits `pcChange`.
   */
  @Method() async reset(): Promise<void> {
    this.engineOptions = initialOptions(this.options, this.hostPalette);
    this.resetHistory();
    if (!this.source) {
      this.setOptions(this.engineOptions, false);
      return;
    }
    await this.load(this.source, ++this.imageSeq, gridOfInput(this.options));
  }

  private ensureClient(): EngineClient {
    if (this.client) return this.client;
    const factory = this.workerFactory;
    try {
      this.client = createEngineClient({ createWorker: factory ? () => factory() as WorkerLike : undefined, workerUrl: this.workerUrl });
    } catch (error) {
      // The factory of the host failed: the engine runs in the main thread.
      console.warn('PixelClean: the engine worker could not be created, the engine runs in the main thread.', error);
      this.client = createEngineClient({ inThread: true });
    }
    return this.client;
  }

  /** Counts `promise` as pending work while it runs: the loader shows, and `whenIdle()` waits for it. */
  private async track<T>(promise: Promise<T>): Promise<T> {
    this.work++;
    this.computing = true;
    try {
      return await promise;
    } finally {
      this.work--;
      if (this.work === 0) {
        this.computing = false;
        const waiters = this.idleWaiters;
        this.idleWaiters = [];
        waiters.forEach(resolve => resolve());
      }
    }
  }

  /** Resolves when no engine work is pending (a scheduled computation is run now). */
  private whenIdle(): Promise<void> {
    if (this.recomputeScheduled) void this.recompute();
    if (this.work === 0) return Promise.resolve();
    return new Promise(resolve => this.idleWaiters.push(resolve));
  }

  /** Runs the engine on the current source and options; the ids of the previous palette are kept for the palette UI. */
  private recompute(keepIds = true): Promise<void> {
    this.recomputeLater.cancel();
    this.recomputeScheduled = false;
    const source = this.source;
    if (!source) return Promise.resolve();
    const options = this.engineOptions;
    const seq = ++this.computeSeq;
    const request = this.ensureClient().process(source, options, { previousPalette: keepIds ? this.result?.palette : undefined });
    return this.track(
      request.then(
        result => {
          if (seq !== this.computeSeq) return;
          const { pixelSize, offsetX, offsetY } = options;
          this.result = result;
          this.resultOptions = options;
          this.grid = { pixelSize, offsetX, offsetY };
          this.emitResultLater();
        },
        error => {
          // Superseded by a newer request (latest wins), or the client was terminated: nothing to report.
          if (isAbortError(error) || seq !== this.computeSeq) return;
          this.fail('engine', 'processing', this.tr.t('error.processing', { detail: error instanceof Error ? error.message : String(error) }), error);
        },
      ),
    );
  }

  private readonly recomputeLater = debounce(() => void this.recompute(), RECOMPUTE_DELAY);

  private scheduleRecompute() {
    this.recomputeScheduled = true;
    this.recomputeLater();
  }

  private readonly emitResultLater = debounce(() => {
    if (this.result && this.resultOptions) this.pcResult.emit(resultDetail(this.result, this.resultOptions));
  }, RESULT_EVENT_DELAY);

  /**
   * Makes `options` the options: emits the change, schedules the persistence and, unless `step` is false, records a step of
   * the history. Changes with the same `step` key in quick succession (a slider drag) are one step.
   */
  private setOptions(options: EngineOptions, step: string | null | false = null) {
    this.engineOptions = options;
    if (step !== false) this.syncHistory(record(this.history, options, Date.now(), step, { coalesceMs: COALESCE_MS }));
    this.settingsDirty = true;
    if (this.picking && options.background.mode !== 'point') this.stopPicking();
    this.persistLater();
    this.pcChange.emit(options);
    this.pcOptionsChange.emit(options);
  }

  private syncHistory(history: History<EngineOptions>) {
    this.history = history;
    this.undoable = canUndo(history);
    this.redoable = canRedo(history);
  }

  /** A new baseline: a new image, or options the host changed. */
  private resetHistory() {
    this.syncHistory(createHistory(this.engineOptions));
  }

  private applyHistory(history: History<EngineOptions>) {
    if (history === this.history) return;
    this.syncHistory(history);
    this.setOptions(history.present, false);
    void this.recompute();
  }

  private readonly undoStep = () => this.applyHistory(undo(this.history));
  private readonly redoStep = () => this.applyHistory(redo(this.history));

  /** Reports an error: a toast, and `pcError`. */
  private fail(kind: PcErrorKind, code: PcErrorCode, message: string, error?: unknown) {
    this.toasts = [...this.toasts, message].slice(-3);
    void this.toaster?.displayToast();
    this.pcError.emit({ kind, code, message, error });
  }

  /** A refused preset name (a toast, and `pcError`). */
  private failPreset(error: PresetError) {
    this.fail('engine', `preset-${error}`, presetErrorMessage(error, this.tr));
  }

  /** Shows an image: cleans it with the engine on its grid (given, else the grid of `options`, else detected). */
  private async load(source: PixelBuffer, seq = ++this.imageSeq, known: GridParams | undefined = this.pendingGrid): Promise<void> {
    this.pendingGrid = undefined;
    this.source = source;
    this.result = undefined;
    this.resultOptions = undefined;
    this.detection = undefined;
    let patch: GridPatch;
    if (known) patch = known;
    else {
      try {
        const detection = await this.track(this.ensureClient().detectGrid(source));
        if (seq !== this.imageSeq) return;
        this.detection = detection;
        patch = detectionToPatch(detection);
      } catch (error) {
        if (isAbortError(error) || seq !== this.imageSeq) return;
        this.fail('engine', 'grid-detection', this.tr.t('error.gridDetection'), error);
        patch = { pixelSize: this.engineOptions.pixelSize, offsetX: this.engineOptions.offsetX, offsetY: this.engineOptions.offsetY };
      }
    }
    this.stopPicking();
    this.setOptions(applyGridPatch(optionsForNewImage(this.engineOptions), patch), false);
    // The steps before belong to the previous image (its grid, its palette edits).
    this.resetHistory();
    await this.recompute(false);
  }

  private loadImageProp() {
    if (!this.image) return;
    // The error is reported (toast, pcError): nothing more to do with it here.
    this.setImage(this.image).catch(() => undefined);
  }

  private readonly loadSample = () => void this.load(canvasToPixelBuffer(generateCorruptedSampleSprite()), ++this.imageSeq, { ...SAMPLE_SPRITE_GRID });

  private readonly onGridChange = (event: CustomEvent<GridPatch>) => {
    this.setOptions(applyGridPatch(this.engineOptions, event.detail), `grid:${Object.keys(event.detail).sort().join(',')}`);
    this.scheduleRecompute();
  };

  private readonly onOutputChange = (event: CustomEvent<Partial<EngineOptions['output']>>) => {
    this.setOptions(applyGridPatch(this.engineOptions, { output: event.detail }), `output:${Object.keys(event.detail).sort().join(',')}`);
    this.scheduleRecompute();
  };

  private readonly onPresetApply = (event: CustomEvent<string>) => {
    const preset = allPresets(this.userPresets).find(p => p.id === event.detail);
    if (!preset) return;
    this.setOptions(applyPreset(this.engineOptions, preset.options));
    void this.recompute();
  };

  private readonly onPresetSave = (event: CustomEvent<string>) => {
    const verdict = addPreset(this.userPresets, event.detail, this.engineOptions);
    if (verdict.ok) this.savePresetList(verdict.presets);
    else this.failPreset(verdict.error);
  };

  private readonly onPresetRename = (event: CustomEvent<PresetRenameDetail>) => {
    const verdict = renamePreset(this.userPresets, event.detail.id, event.detail.name);
    if (verdict.ok) this.savePresetList(verdict.presets);
    else this.failPreset(verdict.error);
  };

  private readonly onPresetDelete = (event: CustomEvent<string>) => {
    const verdict = deletePreset(this.userPresets, event.detail);
    if (verdict.ok) this.savePresetList(verdict.presets);
  };

  /** The id of the preset the options match, for the menu of the grid panel. */
  private get currentPresetId(): string | null {
    return allPresets(this.userPresets).find(p => matchesPreset(this.engineOptions, p.options))?.id ?? null;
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
    this.setOptions(applyGridPatch(this.engineOptions, { background: { mode: 'point', point: { x, y } } }));
    this.stopPicking();
    void this.recompute();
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

  private readonly onPaletteChange = (event: CustomEvent<PaletteSettings>) => {
    const next = normalizeOptions({ ...this.engineOptions, ...event.detail });
    // The colour budget is a slider: its changes in a drag are one step.
    const onlyBudget = next.maxColors !== this.engineOptions.maxColors && JSON.stringify(next.palette) === JSON.stringify(this.engineOptions.palette);
    this.setOptions(next, onlyBudget ? 'palette:maxColors' : null);
    void this.recompute();
  };

  private readonly onAutoDetect = async () => {
    const source = this.source;
    if (!source) return;
    const seq = this.imageSeq;
    try {
      const detection = await this.track(this.ensureClient().detectGrid(source));
      if (seq !== this.imageSeq) return;
      this.detection = detection;
      this.setOptions(applyGridPatch(this.engineOptions, detectionToPatch(detection)));
      void this.recompute();
    } catch (error) {
      if (!isAbortError(error) && seq === this.imageSeq) this.fail('engine', 'grid-detection', this.tr.t('error.gridDetection'), error);
    }
  };

  private readonly onApply = () => void this.apply();

  private readonly onCancel = () => this.pcCancel.emit();

  private importImage(file: File) {
    this.setImage(file).catch(() => undefined);
  }

  private readonly importFile = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    // So that the same file can be chosen again.
    input.value = '';
    if (file) this.importImage(file);
  };

  private readonly onPaste = (event: ClipboardEvent) => {
    if (this.mode === 'plugin') return;
    const file = firstImageFile(event.clipboardData?.files);
    if (!file) return;
    event.preventDefault();
    this.importImage(file);
  };

  private readonly onDragOver = (event: DragEvent) => {
    if (this.mode === 'plugin' || !dragHasFiles(event.dataTransfer?.types)) return;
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
    if (this.mode === 'plugin' || !dragHasFiles(event.dataTransfer?.types)) return;
    event.preventDefault();
    const file = firstImageFile(event.dataTransfer?.files);
    if (file) this.importImage(file);
    else this.fail('image', 'not-an-image', this.tr.t('error.notAnImage'));
  };

  // Paste and drop listeners live on the element itself (not on window or document), so they only see what happens in the
  // editor, and they go away with it.
  connectedCallback() {
    // A language registered or changed in the browser: the messages may have changed.
    this.stopLocales = onLocalesChange(() => forceUpdate(this));
    this.host.addEventListener('paste', this.onPaste);
    this.host.addEventListener('dragover', this.onDragOver);
    this.host.addEventListener('dragleave', this.onDragLeave);
    this.host.addEventListener('drop', this.onDrop);
    this.host.addEventListener('keydown', this.onKeyDown);
    // Back in the page (moved by the host, e.g. into a dialog): the work stopped at the disconnection runs again.
    if (this.source && !this.client) void this.recompute();
  }

  disconnectedCallback() {
    this.stopLocales?.();
    this.host.removeEventListener('paste', this.onPaste);
    this.host.removeEventListener('dragover', this.onDragOver);
    this.host.removeEventListener('dragleave', this.onDragLeave);
    this.host.removeEventListener('drop', this.onDrop);
    this.host.removeEventListener('keydown', this.onKeyDown);
    this.flushSettings();
    this.recomputeLater.cancel();
    this.recomputeScheduled = false;
    this.emitResultLater.cancel();
    // Rejects the pending requests (ignored) and releases the worker.
    this.client?.terminate();
    this.client = undefined;
  }

  /** The content of a panel. */
  private renderPanel(region: SidebarPanel['region']) {
    const { locale, messages } = this;
    if (region === 'grid') {
      return (
        <pc-grid-settings
          locale={locale}
          messages={messages}
          options={this.engineOptions}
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
          locale={locale}
          messages={messages}
          result={this.result}
          output={this.engineOptions.output}
          onPcOutputChange={this.onOutputChange}
          ref={element => (this.exportPanel = element)}
        ></pc-export-settings>
      );
    }
    return (
      <pc-palette
        locale={locale}
        messages={messages}
        ref={element => (this.paletteElement = element)}
        settings={paletteSettingsOf(this.engineOptions)}
        result={this.result}
        onPcPaletteChange={this.onPaletteChange}
        onPcPaletteHighlight={event => (this.highlightedColorId = event.detail.id)}
      ></pc-palette>
    );
  }

  private renderActions() {
    const { tr } = this;
    const history = [
      <ds-trigger type="button" mods="stl-3,sm" label={tr.t('editor.undoLabel')} disabled={!this.undoable} onClick={this.undoStep}>
        {tr.t('editor.undo')}
      </ds-trigger>,
      <ds-trigger type="button" mods="stl-3,sm" label={tr.t('editor.redoLabel')} disabled={!this.redoable} onClick={this.redoStep}>
        {tr.t('editor.redo')}
      </ds-trigger>,
    ];
    if (this.mode === 'plugin') {
      return [
        ...history,
        <ds-trigger type="button" mods="stl-3,sm" onClick={this.onCancel}>
          {tr.t('editor.cancel')}
        </ds-trigger>,
        <ds-trigger type="button" mods="stl-1,sm" disabled={!this.result} onClick={this.onApply}>
          {tr.t('editor.apply')}
        </ds-trigger>,
      ];
    }
    return [
      ...history,
      <input
        class="pc-editor__file"
        type="file"
        accept="image/*"
        hidden
        aria-label={tr.t('editor.importLabel')}
        ref={element => (this.fileInput = element)}
        onChange={this.importFile}
      />,
      <ds-trigger type="button" mods="stl-2,sm" onClick={() => this.fileInput?.click()}>
        {tr.t('editor.import')}
      </ds-trigger>,
      <ds-trigger type="button" mods="stl-3,sm" onClick={this.loadSample}>
        Sprite de test
      </ds-trigger>,
      <ds-trigger type="button" mods="stl-1,sm" disabled={!this.result} onClick={() => void this.exportPanel?.exportFile('png')}>
        {tr.t('editor.exportPng')}
      </ds-trigger>,
    ];
  }

  render() {
    const { tr } = this;
    return (
      <Host
        class={{ 'pc-editor': true, '--dragging': this.dragging, '--computing': this.computing }}
        // The language of the messages: assistive technologies read them in it, and dot-stash takes its plural rules.
        lang={tr.locale}
        tabindex="-1"
        aria-busy={this.computing ? 'true' : null}
      >
        <header class="pc-editor__header">
          <div class="pc-editor__brand">
            <span class="pc-editor__logo" aria-hidden="true"></span>
            <span class="pc-editor__title">PixelClean</span>
          </div>
          <div class="pc-editor__actions" data-region="actions">
            {this.renderActions()}
          </div>
        </header>

        <div class="pc-editor__workspace">
          <aside class="pc-editor__sidebar" aria-label={tr.t('editor.settings')}>
            {SIDEBAR_PANELS.map(panel => (
              <ds-panel key={panel.region} type="collapsible" level={this.headingLevel} expanded>
                <span slot="title">{tr.t(panel.title)}</span>
                <div class="pc-editor__panel-body" data-region={panel.region}>
                  {this.renderPanel(panel.region)}
                </div>
              </ds-panel>
            ))}
          </aside>

          <section class="pc-editor__view" data-region="view" aria-label={tr.t('editor.view')}>
            <pc-viewport
              locale={this.locale}
              messages={this.messages}
              ref={element => (this.viewportElement = element)}
              source={this.source}
              result={this.result}
              grid={this.grid}
              highlightIndex={indexOfEntry(this.result, this.highlightedColorId)}
              onPcPickColor={this.onPick}
            ></pc-viewport>
            {this.computing && <ds-loader class="pc-editor__loader" size="sm" label={tr.t('editor.computing')}></ds-loader>}
            {this.dragging && <div class="pc-editor__drop">{tr.t('editor.drop')}</div>}
          </section>
        </div>

        <ds-toaster mods="error" position="bottom,right" closingDelay={TOAST_DELAY} messages={this.toasts} ref={element => (this.toaster = element)}></ds-toaster>
      </Host>
    );
  }
}
