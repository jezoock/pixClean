import { Component, Host, Prop, h } from '@stencil/core';
// The dot-stash components the editor renders: a side-effect import of their module makes them components of this
// library (Stencil compiles them from the dot-stash collection), defined with <pc-editor> by its defineCustomElement()
// and by the lazy loader. See "From another Stencil library" in the dot-stash README.
import 'dot-stash/components/ds-panel.js';
import 'dot-stash/components/ds-trigger.js';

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
 * The regions are empty for now; later tasks fill them with sub-components: the view (`data-region="view"`), the panels
 * (`data-region="grid"`, `"palette"`, `"export"`) and the actions (`data-region="actions"`).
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

  render() {
    return (
      <Host class="pc-editor">
        <header class="pc-editor__header">
          <div class="pc-editor__brand">
            <span class="pc-editor__logo" aria-hidden="true"></span>
            <span class="pc-editor__title">PixelClean</span>
          </div>
          {/* The actions, disabled until the engine is wired to the editor. */}
          <div class="pc-editor__actions" data-region="actions">
            <ds-trigger type="button" mods="stl-2,sm" disabled>
              Importer
            </ds-trigger>
            <ds-trigger type="button" mods="stl-3,sm" disabled>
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
                <div class="pc-editor__panel-body" data-region={panel.region}></div>
              </ds-panel>
            ))}
          </aside>

          <section class="pc-editor__view" data-region="view" aria-label="Vue de l'image"></section>
        </div>
      </Host>
    );
  }
}
