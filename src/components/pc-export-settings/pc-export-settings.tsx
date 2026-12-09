import { Component, Event, Host, Method, Prop, State, forceUpdate, h } from '@stencil/core';
import type { EventEmitter } from '@stencil/core';
// The dot-stash components this panel renders (see pc-editor.tsx for why they are imported here).
import 'dot-stash/components/ds-field.js';
import 'dot-stash/components/ds-select.js';
import 'dot-stash/components/ds-toggle.js';
import 'dot-stash/components/ds-toggle-group.js';
import 'dot-stash/components/ds-trigger.js';
import { LIMITS, OUTPUT_MODES } from '../../engine';
import type { OutputMode, OutputOptions, PaletteFormat, ProcessResult } from '../../engine';
import { getTranslator, onLocalesChange } from '../../i18n';
import type { PcLocale, PcMessages, PcTranslator } from '../../i18n';
import { DEFAULT_EXPORT_SETTINGS, PALETTE_FORMATS, buildExportFile, downloadFile, normalizeScale } from '../settings/export-state';
import type { ExportFile, ExportKind, PngMode } from '../settings/export-state';

/** The settings of the export, sent with `pcExportSettingsChange`. */
export interface ExportSettingsDetail {
  scale: number;
  png: PngMode;
  paletteFormat: PaletteFormat;
}

/**
 * The "Export" panel: scale factor, indexed or RGBA PNG, palette file format. A click on an export button builds the
 * file with the engine encoders and emits `pcExport`; the standalone demo downloads it (a Blob and an anchor) unless the
 * host cancels the event (`preventDefault()`) to take the file itself.
 */
@Component({
  tag: 'pc-export-settings',
  shadow: false,
})
export class PcExportSettings {
  /** The engine result to export (the palette as edited). Without it, the export buttons are disabled. */
  @Prop() result?: ProcessResult;

  /** The output size options of the engine (`options.output`): the size of the rendered image. Without them, the group is not shown. */
  @Prop() output?: OutputOptions;

  /** Base name of the exported files, without extension. */
  @Prop() basename: string = 'pixelclean';

  /** The language of the panel: `'auto'` (the languages of the browser), `'fr'`, `'en'` or a registered one. The editor sets it. */
  @Prop() locale: PcLocale = 'auto';

  /** Messages over those of the language (see `PcMessages`). The editor sets it. */
  @Prop() messages?: PcMessages;

  @State() scale: number = DEFAULT_EXPORT_SETTINGS.scale;
  @State() png: PngMode = DEFAULT_EXPORT_SETTINGS.png;
  @State() paletteFormat: PaletteFormat = 'gpl';

  /**
   * An export is ready: the detail is the file (`kind`, `filename`, `mime`, `data`, `blob`). Cancelable: when the host
   * calls `preventDefault()`, the component does not download it.
   */
  @Event({ cancelable: true }) pcExport!: EventEmitter<ExportFile>;

  /** A change of the output size of the engine (the editor owns it, as part of the engine options): only the changed keys. */
  @Event() pcOutputChange!: EventEmitter<Partial<OutputOptions>>;

  /** A change of the export settings. */
  @Event() pcExportSettingsChange!: EventEmitter<ExportSettingsDetail>;

  private stopLocales?: () => void;

  connectedCallback() {
    // A language registered or changed in the browser: the messages may have changed.
    this.stopLocales = onLocalesChange(() => forceUpdate(this));
  }

  disconnectedCallback() {
    this.stopLocales?.();
  }

  private get tr(): PcTranslator {
    return getTranslator(this.locale, this.messages);
  }

  /** Exports `kind` (`png`, or a palette format) with the current settings, as the buttons do. */
  @Method() async exportFile(kind: ExportKind): Promise<void> {
    this.run(kind);
  }

  private settingsChanged() {
    this.pcExportSettingsChange.emit({ scale: this.scale, png: this.png, paletteFormat: this.paletteFormat });
  }

  private run(kind: ExportKind) {
    if (!this.result) return;
    const file = buildExportFile(this.result, kind, { scale: this.scale, png: this.png }, this.basename);
    const proceed = this.pcExport.emit(file);
    if (!proceed.defaultPrevented) downloadFile(file);
  }

  render() {
    const none = !this.result;
    const { output, tr } = this;
    return (
      <Host class="pc-settings">
        {output && (
          <div class="pc-settings__group">
            <div class="pc-settings__field">
              <span class="pc-settings__label">{tr.t('export.outputSize')}</span>
              <ds-select
                // Rebuilt when the value or the language changes: its box only follows the choices of the user.
                key={`output/${output.mode}/${tr.locale}`}
                label={tr.t('export.outputSize')}
                mods="sm"
                default-value={output.mode}
                onValueChange={(event: CustomEvent<{ selectedOption?: HTMLOptionElement }>) => {
                  const value = event.detail.selectedOption?.value as OutputMode | undefined;
                  if (value && OUTPUT_MODES.includes(value) && value !== output.mode) this.pcOutputChange.emit({ mode: value });
                }}
              >
                {OUTPUT_MODES.map(mode => (
                  <option key={mode} value={mode} selected={mode === output.mode}>
                    {tr.t(`output.${mode}`)}
                  </option>
                ))}
              </ds-select>
            </div>
            {output.mode === 'scale' && (
              <ds-field label={tr.t('export.cellSize')} hint={tr.t('export.cellSizeHint', { min: LIMITS.outputScale.min, max: LIMITS.outputScale.max })}>
                <input
                  type="number"
                  min={LIMITS.outputScale.min}
                  max={LIMITS.outputScale.max}
                  step="1"
                  inputMode="numeric"
                  value={String(output.scale)}
                  onChange={(event: Event) => {
                    const input = event.currentTarget as HTMLInputElement;
                    if (Number.isFinite(input.valueAsNumber)) this.pcOutputChange.emit({ scale: input.valueAsNumber });
                    else input.value = String(output.scale);
                  }}
                />
                <span slot="suffix">px</span>
              </ds-field>
            )}
          </div>
        )}

        <ds-field label={tr.t('export.scale')} hint={tr.t('export.scaleHint')}>
          <input
            type="number"
            min="1"
            max="32"
            step="1"
            inputMode="numeric"
            value={String(this.scale)}
            onChange={(event: Event) => {
              const input = event.currentTarget as HTMLInputElement;
              this.scale = normalizeScale(input.value === '' ? this.scale : input.valueAsNumber);
              input.value = String(this.scale);
              this.settingsChanged();
            }}
          />
          <span slot="suffix">×</span>
        </ds-field>

        <div class="pc-settings__field">
          <span class="pc-settings__label">{tr.t('export.pngType')}</span>
          <ds-toggle-group
            type="radio"
            name="pc-png-mode"
            label={tr.t('export.pngType')}
            onToggleValueChange={(event: CustomEvent<{ value: string[] }>) => {
              const value = event.detail.value[0] as PngMode | undefined;
              if (value && value !== this.png) {
                this.png = value;
                this.settingsChanged();
              }
            }}
          >
            <label class="pc-settings__choice">
              <ds-toggle value="indexed" label={tr.t('export.pngIndexed')} checked={this.png === 'indexed'}></ds-toggle>
              <span>{tr.t('export.pngIndexed')}</span>
            </label>
            <label class="pc-settings__choice">
              <ds-toggle value="rgba" label={tr.t('export.pngRgba')} checked={this.png === 'rgba'}></ds-toggle>
              <span>{tr.t('export.pngRgba')}</span>
            </label>
          </ds-toggle-group>
        </div>

        <ds-trigger type="button" mods="stl-1,sm" disabled={none} onClick={() => this.run('png')}>
          {tr.t('export.exportPng')}
        </ds-trigger>

        <div class="pc-settings__field">
          <span class="pc-settings__label">{tr.t('export.paletteFormat')}</span>
          <ds-select
            key={`palette-format/${tr.locale}`}
            label={tr.t('export.paletteFormat')}
            mods="sm"
            default-value={this.paletteFormat}
            onValueChange={(event: CustomEvent<{ selectedOption?: HTMLOptionElement }>) => {
              const value = event.detail.selectedOption?.value as PaletteFormat | undefined;
              if (value && PALETTE_FORMATS.includes(value)) {
                this.paletteFormat = value;
                this.settingsChanged();
              }
            }}
          >
            {PALETTE_FORMATS.map(format => (
              <option key={format} value={format} selected={format === this.paletteFormat}>
                {tr.t(`export.format.${format}`)}
              </option>
            ))}
          </ds-select>
        </div>

        <ds-trigger type="button" mods="stl-2,sm" disabled={none} onClick={() => this.run(this.paletteFormat)}>
          {tr.t('export.exportPalette')}
        </ds-trigger>
      </Host>
    );
  }
}
