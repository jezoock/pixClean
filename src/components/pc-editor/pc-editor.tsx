import { Component, Host, Prop, State, Watch, h } from '@stencil/core';
// The dot-stash components the editor renders: a side-effect import of their module makes them components of this
// library (Stencil compiles them from the dot-stash collection), defined with <pc-editor> by its defineCustomElement()
// and by the lazy loader. See "From another Stencil library" in the dot-stash README.
import 'dot-stash/components/ds-panel.js';
import 'dot-stash/components/ds-trigger.js';
import { SAMPLE_SPRITE_GRID, generateCorruptedSampleSprite } from '../../demo/sample-sprite';
import { autoDetectGrid, normalizeOptions, processPixelArt } from '../../engine';
import type { GridParams, PixelBuffer, ProcessResult } from '../../engine';
import { createPaletteSettings, hostColorsFromInput, indexOfEntry, withHostColors, withoutEdits } from '../pc-palette/palette-model';
import type { HostPaletteInput, PaletteSettings } from '../pc-palette/palette-model';
import { canvasToPixelBuffer, fileToPixelBuffer } from '../pc-viewport/pixel-buffer';
import type { PickColorDetail } from '../pc-viewport/pc-viewport';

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
 * the detected grid. The palette panel (`data-region="palette"`) holds a `<pc-palette>`; the other panels
 * (`data-region="grid"`, `"export"`) are empty for now: later tasks fill them with sub-components.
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

  @State() source?: PixelBuffer;
  @State() grid?: GridParams;
  @State() result?: ProcessResult;
  @State() error?: string;
  /** The palette options the user sets in the palette panel (colour budget, source, host colours, edits). */
  @State() paletteSettings: PaletteSettings = createPaletteSettings();
  /** The palette entry the pointer or the focus is on in the palette panel: its pixels are highlighted in the view. */
  @State() highlightedColorId: string | null = null;

  private fileInput?: HTMLInputElement;
  private paletteElement?: HTMLPcPaletteElement;

  componentWillLoad() {
    this.paletteSettings = createPaletteSettings(this.hostPalette);
  }

  @Watch('hostPalette')
  onHostPaletteChange() {
    this.paletteSettings = withHostColors(this.paletteSettings, hostColorsFromInput(this.hostPalette));
    this.process();
  }

  /** The options of the engine: the grid and the palette settings (the other options keep their defaults for now). */
  private engineOptions(grid: GridParams) {
    return normalizeOptions({ ...grid, ...this.paletteSettings });
  }

  /** Runs the engine again with the current palette settings; the palette keeps the ids of its colours. */
  private process() {
    if (!this.source || !this.grid) return;
    this.result = processPixelArt(this.source, this.engineOptions(this.grid), { previousPalette: this.result?.palette });
  }

  /** Shows an image: cleans it with the engine on its grid (detected unless given). */
  private load(source: PixelBuffer, grid: GridParams = autoDetectGrid(source)) {
    this.source = source;
    this.grid = grid;
    // The edits of the palette belong to the previous image.
    this.paletteSettings = withoutEdits(this.paletteSettings);
    this.result = processPixelArt(source, this.engineOptions(grid));
    this.error = undefined;
  }

  private readonly changePalette = (event: CustomEvent<PaletteSettings>) => {
    this.paletteSettings = event.detail;
    this.process();
  };

  private renderRegion(region: SidebarPanel['region']) {
    if (region !== 'palette') return null;
    return (
      <pc-palette
        ref={element => (this.paletteElement = element)}
        settings={this.paletteSettings}
        result={this.result}
        onPcPaletteChange={this.changePalette}
        onPcPaletteHighlight={event => (this.highlightedColorId = event.detail.id)}
      ></pc-palette>
    );
  }

  private readonly loadSample = () => this.load(canvasToPixelBuffer(generateCorruptedSampleSprite()), { ...SAMPLE_SPRITE_GRID });

  private readonly importFile = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    // So that the same file can be chosen again.
    input.value = '';
    if (!file) return;
    try {
      this.load(await fileToPixelBuffer(file));
    } catch {
      this.error = `Impossible de lire « ${file.name} » : ce n’est pas une image.`;
    }
  };

  render() {
    return (
      <Host class="pc-editor">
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
            <ds-trigger type="button" mods="stl-1,sm" disabled>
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
                  {this.renderRegion(panel.region)}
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
