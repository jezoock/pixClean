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

/** Delay before the engine runs again after a change of the options (a slider drag sends many). */
const RECOMPUTE_DELAY = 150;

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

  /** The options changed (grid settings, a new image): the detail is the normalized `EngineOptions`. */
  @Event() pcOptionsChange!: EventEmitter<EngineOptions>;

  @Element() host!: HTMLElement;

  private fileInput?: HTMLInputElement;
  private exportPanel?: HTMLPcExportSettingsElement;
  private paletteElement?: HTMLPcPaletteElement;

  componentWillLoad() {
    // The host palette is the default source of the palette.
    this.options = normalizeOptions({ ...this.options, palette: createPaletteSettings(this.hostPalette).palette });
  }

  @Watch('hostPalette')
  onHostPaletteChange() {
    this.setOptions(normalizeOptions({ ...this.options, ...withHostColors(paletteSettingsOf(this.options), hostColorsFromInput(this.hostPalette)) }));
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

  private setOptions(options: EngineOptions) {
    this.options = options;
    this.pcOptionsChange.emit(options);
  }

  /** Shows an image: cleans it with the engine on its grid (detected unless given). */
  private load(source: PixelBuffer, known?: GridParams) {
    const detection = known ? undefined : autoDetectGrid(source);
    this.source = source;
    this.detection = detection;
    this.setOptions(applyGridPatch(optionsForNewImage(this.options), known ?? detectionToPatch(detection!)));
    this.recompute(false);
    this.error = undefined;
  }

  private readonly loadSample = () => this.load(canvasToPixelBuffer(generateCorruptedSampleSprite()), { ...SAMPLE_SPRITE_GRID });

  private readonly onGridChange = (event: CustomEvent<GridPatch>) => {
    this.setOptions(applyGridPatch(this.options, event.detail));
    this.recomputeLater();
  };

  private readonly onPaletteChange = (event: CustomEvent<PaletteSettings>) => {
    this.setOptions(normalizeOptions({ ...this.options, ...event.detail }));
    this.recompute();
  };

  private readonly onAutoDetect = () => {
    if (!this.source) return;
    this.detection = autoDetectGrid(this.source);
    this.setOptions(applyGridPatch(this.options, detectionToPatch(this.detection)));
    this.recompute();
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
  }

  disconnectedCallback() {
    this.host.removeEventListener('paste', this.onPaste);
    this.host.removeEventListener('dragover', this.onDragOver);
    this.host.removeEventListener('dragleave', this.onDragLeave);
    this.host.removeEventListener('drop', this.onDrop);
    this.recomputeLater.cancel();
  }

  /** The content of a panel. */
  private renderPanel(region: SidebarPanel['region']) {
    if (region === 'grid') {
      return (
        <pc-grid-settings
          options={this.options}
          detection={this.detection}
          disabled={!this.source}
          onPcGridChange={this.onGridChange}
          onPcAutoDetect={this.onAutoDetect}
        ></pc-grid-settings>
      );
    }
    if (region === 'export') {
      return <pc-export-settings result={this.result} ref={element => (this.exportPanel = element)}></pc-export-settings>;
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
              source={this.source}
              result={this.result}
              grid={this.grid}
              highlightIndex={indexOfEntry(this.result, this.highlightedColorId)}
              onPcPickColor={(event: CustomEvent<PickColorDetail>) => void this.paletteElement?.selectPicked(event.detail)}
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
