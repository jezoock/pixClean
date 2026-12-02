import { Component, Event, Host, Prop, h } from '@stencil/core';
import type { EventEmitter } from '@stencil/core';
// The dot-stash components this panel renders (see pc-editor.tsx for why they are imported here).
import 'dot-stash/components/ds-field.js';
import 'dot-stash/components/ds-range.js';
import 'dot-stash/components/ds-select.js';
import 'dot-stash/components/ds-toggle.js';
import 'dot-stash/components/ds-tooltip.js';
import 'dot-stash/components/ds-trigger.js';
import { SAMPLING_MODES } from '../../engine';
import type { EngineOptions, GridDetection, SamplingMode } from '../../engine';
import { SAMPLING_LABELS, summarizeDetection } from '../settings/settings-state';
import type { GridPatch } from '../settings/settings-state';

/** Reads a finite number from a native input, or undefined while it holds none (empty, partial). */
const numberOf = (input: HTMLInputElement): number | undefined => {
  const value = input.valueAsNumber;
  return Number.isFinite(value) ? value : undefined;
};

/**
 * The "Grille & anti-mixels" panel: auto-detection of the grid (with its result and confidence), pixel size, offset,
 * sampling mode, alpha threshold and despeckle. It only renders `options` and reports the changes as events: the editor
 * owns the state (`EngineOptions`) and sends it back down.
 */
@Component({
  tag: 'pc-grid-settings',
  shadow: false,
})
export class PcGridSettings {
  /** The options the panel shows (normalized `EngineOptions`). */
  @Prop() options!: EngineOptions;

  /** Result of the last auto-detection, shown under the button (detected size and offset, confidence). */
  @Prop() detection?: GridDetection;

  /** Disables the controls (no image to clean yet). */
  @Prop() disabled: boolean = false;

  /** A change of the grid and anti-mixel options: only the changed keys (`GridPatch`). */
  @Event() pcGridChange!: EventEmitter<GridPatch>;

  /** The user asked for an auto-detection of the grid. */
  @Event() pcAutoDetect!: EventEmitter<void>;

  private readonly change = (patch: GridPatch): void => {
    this.pcGridChange.emit(patch);
  };

  private numberField(label: string, key: 'pixelSize' | 'offsetX' | 'offsetY', min: number, suffix?: string) {
    return (
      <ds-field label={label}>
        <input
          type="number"
          min={min}
          step="any"
          inputMode="decimal"
          value={String(this.options[key])}
          disabled={this.disabled}
          onChange={(event: Event) => {
            const input = event.currentTarget as HTMLInputElement;
            const value = numberOf(input);
            // Back to the current value when the field was emptied (the options always hold a valid number).
            if (value === undefined) input.value = String(this.options[key]);
            else this.change({ [key]: value });
          }}
        />
        {suffix && <span slot="suffix">{suffix}</span>}
      </ds-field>
    );
  }

  render() {
    const { options, detection } = this;
    const summary = detection && summarizeDetection(detection);
    return (
      <Host class="pc-settings">
        <div class="pc-settings__detect">
          <ds-tooltip has-arrow>
            <ds-trigger type="button" mods="stl-2,sm" disabled={this.disabled} onClick={() => this.pcAutoDetect.emit()}>
              Détecter la grille
            </ds-trigger>
            <span slot="message">Cherche la taille du pixel et le décalage de la grille à partir des contours de l’image.</span>
          </ds-tooltip>
          {summary && (
            <p class={{ 'pc-settings__detection': true, '--low': summary.low }} role="status" data-testid="detection">
              <span>{summary.grid}</span>
              <span>{summary.confidence}</span>
              {summary.low && <span>Image probablement pas en pixel art : vérifiez la grille.</span>}
            </p>
          )}
        </div>

        {this.numberField('Taille du pixel', 'pixelSize', 1, 'px')}
        <div class="pc-settings__row">
          {this.numberField('Décalage X', 'offsetX', 0, 'px')}
          {this.numberField('Décalage Y', 'offsetY', 0, 'px')}
        </div>

        <div class="pc-settings__field">
          <span class="pc-settings__label">Échantillonnage</span>
          <ds-select
            label="Échantillonnage"
            mods="sm"
            default-value={options.samplingMode}
            onValueChange={(event: CustomEvent<{ selectedOption?: HTMLOptionElement }>) => {
              const value = event.detail.selectedOption?.value as SamplingMode | undefined;
              if (value && SAMPLING_MODES.includes(value)) this.change({ samplingMode: value });
            }}
            disabled={this.disabled}
          >
            {SAMPLING_MODES.map(mode => (
              <option key={mode} value={mode} selected={mode === options.samplingMode}>
                {SAMPLING_LABELS[mode]}
              </option>
            ))}
          </ds-select>
        </div>

        <div class="pc-settings__range">
          <div class="pc-settings__range-head">
            <span class="pc-settings__label">Seuil d’alpha</span>
            <output class="pc-settings__value">{options.alphaThreshold}</output>
          </div>
          <ds-range>
            <input
              type="range"
              min="0"
              max="255"
              step="1"
              aria-label="Seuil d’alpha"
              value={String(options.alphaThreshold)}
              disabled={this.disabled}
              onInput={(event: Event) => this.change({ alphaThreshold: Number((event.currentTarget as HTMLInputElement).value) })}
            />
          </ds-range>
        </div>

        <label class="pc-settings__choice">
          <ds-toggle
            type="switch"
            checked={options.despeckle}
            disabled={this.disabled}
            onToggle={(event: Event) => {
              this.change({ despeckle: (event as CustomEvent<{ checked: boolean }>).detail.checked });
            }}
          ></ds-toggle>
          <span>Éliminer les pixels isolés</span>
        </label>
      </Host>
    );
  }
}
