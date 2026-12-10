import { Component, Element, Event, Host, Prop, State, forceUpdate, h } from '@stencil/core';
import type { EventEmitter } from '@stencil/core';
// The dot-stash components this panel renders (see pc-editor.tsx for why they are imported here).
import 'dot-stash/components/ds-field.js';
import 'dot-stash/components/ds-icon.js';
import 'dot-stash/components/ds-range.js';
import 'dot-stash/components/ds-select.js';
import 'dot-stash/components/ds-toggle.js';
import 'dot-stash/components/ds-tooltip.js';
import 'dot-stash/components/ds-trigger.js';
import { BACKGROUND_MODES, COLOR_METRIC_NAMES, GRID_ADAPT_MODES, GRID_EXTRA_MODES, GRID_RECOMPUTE_MODES, LIMITS, SAMPLING_MODES } from '../../engine';
import type { BackgroundMode, ColorMetricName, EngineOptions, GridAdapt, GridDetection, GridExtra, GridRecompute, ProcessResult, SamplingMode } from '../../engine';
import { getTranslator, onLocalesChange } from '../../i18n';
import type { PcLocale, PcMessages, PcTranslator } from '../../i18n';
import { Dialog, dismissTooltips, focusDialog } from '../dialog/dialog';
import { BUILTIN_PRESETS, addPreset, isBuiltinId, presetErrorMessage, presetLabel, renamePreset } from '../presets/presets';
import type { Preset, PresetError } from '../presets/presets';
import { formatColorList, gridFieldValue, parseColorList, summarizeDetection, summarizeMultipass, toleranceOfPercent, tolerancePercent } from '../settings/settings-state';
import type { GridGroupPatch, GridPatch } from '../settings/settings-state';

/** The bubble of a help opens to the left of its "?", at the right edge of the sidebar: it stays inside the panel. */
const HELP_POSITION = 'left' as unknown as HTMLDsTooltipElement['position'];

/** Reads a finite number from a native input, or undefined while it holds none (empty, partial). */
const numberOf = (input: HTMLInputElement): number | undefined => {
  const value = input.valueAsNumber;
  return Number.isFinite(value) ? value : undefined;
};

/** What `pcPresetRename` carries. */
export interface PresetRenameDetail {
  id: string;
  name: string;
}

interface SelectEntry {
  value: string;
  label: string;
}

/**
 * The "Grille & anti-mixels" panel: presets, auto-detection of the grid (with its result and confidence), pixel size,
 * offset, whole pixels, the recompute of the grid (uniform or multi-pass, with its adaptation, cleanliness tolerance,
 * maximum passes and handling of extra pixels, and the status of the last result), sampling mode, colour metric, alpha
 * threshold, despeckle and background removal (mode, tolerance, connected or global, colours or a point picked with the
 * eyedropper of the view). It only renders `options` and reports the changes as events: the editor owns the state
 * (`EngineOptions`, the presets) and sends it back down.
 */
@Component({
  tag: 'pc-grid-settings',
  shadow: false,
})
export class PcGridSettings {
  @Element() host!: HTMLElement;

  /** The options the panel shows (normalized `EngineOptions`). */
  @Prop() options!: EngineOptions;

  /** Result of the last auto-detection, shown under the button (detected size and offset, confidence). */
  @Prop() detection?: GridDetection;

  /** The last result of the engine: the multi-pass status line (passes, mixed cells, grid size, inserted columns and rows). */
  @Prop() result?: ProcessResult;

  /** Disables the controls (no image to clean yet). */
  @Prop() disabled: boolean = false;

  /** The presets of the menu: the built-in ones first, then the user's (`id`, `name`). */
  @Prop() presets: readonly Preset[] = BUILTIN_PRESETS;

  /** The id of the preset whose settings the options have now, or null (shown as "Personnalisé"). */
  @Prop() presetId: string | null = null;

  /** The eyedropper of the view is waiting for the user to click the background colour. */
  @Prop() picking: boolean = false;

  /** The language of the panel: `'auto'` (the languages of the browser), `'fr'`, `'en'` or a registered one. The editor sets it. */
  @Prop() locale: PcLocale = 'auto';

  /** Messages over those of the language (see `PcMessages`). The editor sets it. */
  @Prop() messages?: PcMessages;

  /** A change of the grid, anti-mixel and background options: only the changed keys (`GridPatch`). */
  @Event() pcGridChange!: EventEmitter<GridPatch>;

  /** The user asked for an auto-detection of the grid. */
  @Event() pcAutoDetect!: EventEmitter<void>;

  /** The user chose a preset: the detail is its id. */
  @Event() pcPresetApply!: EventEmitter<string>;

  /** The user saves the current settings as a new preset: the detail is the name. */
  @Event() pcPresetSave!: EventEmitter<string>;

  /** The user renamed a user preset. */
  @Event() pcPresetRename!: EventEmitter<PresetRenameDetail>;

  /** The user deleted a user preset: the detail is its id. */
  @Event() pcPresetDelete!: EventEmitter<string>;

  /** The user starts (`true`) or cancels (`false`) picking the background point in the view. */
  @Event() pcBackgroundPick!: EventEmitter<boolean>;

  /** The dialog that is open: the name of a new preset (`save`), the new name of the selected one (`rename`), or its deletion (`delete`). */
  @State() dialog: 'save' | 'rename' | 'delete' | null = null;
  /** The refusal of the name field, shown under it. */
  @State() nameError: PresetError | null = null;

  private nameInput?: HTMLInputElement;
  /** The select the user just changed: it is rebuilt with its new value (see `select`), so it gets the focus back. */
  private refocus: string | null = null;
  /** The next render moves the focus into the dialog: to its field (the name), or to its cancel button (a deletion). */
  private focusDialogOn: 'field' | 'cancel' | null = null;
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

  componentDidRender() {
    if (this.refocus) {
      this.host.querySelector<HTMLSelectElement>(`[data-select="${this.refocus}"] select`)?.focus();
      this.refocus = null;
    }
    if (this.focusDialogOn && this.dialog) {
      focusDialog(this.host, `preset-${this.dialog}`, this.focusDialogOn);
      this.focusDialogOn = null;
    }
  }

  private readonly change = (patch: GridPatch): void => {
    this.pcGridChange.emit(patch);
  };

  /**
   * A ds-select whose box follows `value`. The box of a ds-select only shows what the user chose, so a value changed from
   * outside (an undo, a preset) would leave it stale: the select is rebuilt (`key`) when its value or its list changes.
   */
  private select(name: string, label: string, value: string, entries: readonly SelectEntry[], onChange: (value: string) => void, disabled = false) {
    const signature = entries.map(entry => `${entry.value}:${entry.label}`).join('|');
    return (
      <ds-select
        key={`${name}/${value}/${signature}`}
        data-select={name}
        label={label}
        mods="sm"
        default-value={value}
        disabled={disabled}
        onValueChange={(event: CustomEvent<{ selectedOption?: HTMLOptionElement }>) => {
          const next = event.detail.selectedOption?.value;
          if (next === undefined || next === value) return;
          this.refocus = name;
          onChange(next);
        }}
      >
        {entries.map(entry => (
          <option key={entry.value} value={entry.value} selected={entry.value === value}>
            {entry.label}
          </option>
        ))}
      </ds-select>
    );
  }

  private numberField(label: string, key: 'pixelSize' | 'offsetX' | 'offsetY', min: number, suffix?: string) {
    const whole = this.options.grid.wholePixels;
    return (
      <ds-field label={label}>
        <input
          type="number"
          name={key}
          min={min}
          step={whole ? '1' : 'any'}
          inputMode={whole ? 'numeric' : 'decimal'}
          value={String(this.options[key])}
          disabled={this.disabled}
          onChange={(event: Event) => {
            const input = event.currentTarget as HTMLInputElement;
            const value = numberOf(input);
            // Back to the current value when the field was emptied (the options always hold a valid number).
            if (value === undefined) {
              input.value = String(this.options[key]);
              return;
            }
            // Whole pixels: the field shows the rounded value at once (the options may not change, so no render would).
            const next = gridFieldValue(value, whole);
            if (next !== value) input.value = String(next);
            this.change({ [key]: next });
          }}
        />
        {suffix && <span slot="suffix">{suffix}</span>}
      </ds-field>
    );
  }

  private changeGrid(patch: GridGroupPatch) {
    this.change({ grid: patch });
  }

  /** A "?" next to a setting: its explanation shows on hover and on the keyboard focus (`ds-tooltip`). */
  private help(topic: string, text: string) {
    return (
      <ds-tooltip class="pc-settings__help" has-arrow position={HELP_POSITION}>
        <ds-trigger type="button" mods="stl-3,sm" label={this.tr.t('grid.help', { topic })}>
          ?
        </ds-trigger>
        <span slot="message">{text}</span>
      </ds-tooltip>
    );
  }

  /** A label of the panel with its help. */
  private labelWithHelp(label: string, hint: string) {
    return (
      <div class="pc-settings__label-row">
        <span class="pc-settings__label">{label}</span>
        {this.help(label, hint)}
      </div>
    );
  }

  /** Whole pixels, and how the cells are placed: uniform grid or multi-pass refinement (and its settings, its status). */
  private renderGridRecompute() {
    const { options, tr } = this;
    const { grid } = options;
    const multipass = grid.multipass;
    const percent = tolerancePercent(multipass.tolerance);
    const status = grid.recompute === 'multipass' ? summarizeMultipass(this.result, tr) : null;
    return [
      <div class="pc-settings__label-row">
        <label class="pc-settings__choice" data-testid="whole-pixels">
          <ds-toggle
            type="switch"
            checked={grid.wholePixels}
            disabled={this.disabled}
            onToggle={(event: Event) => this.changeGrid({ wholePixels: (event as CustomEvent<{ checked: boolean }>).detail.checked })}
          ></ds-toggle>
          <span>{tr.t('grid.wholePixels')}</span>
        </label>
        {this.help(tr.t('grid.wholePixels'), tr.t('grid.wholePixelsHint'))}
      </div>,

      <div class="pc-settings__field">
        {this.labelWithHelp(tr.t('grid.recompute'), tr.t('grid.recomputeHint'))}
        {this.select(
          'recompute',
          tr.t('grid.recompute'),
          grid.recompute,
          GRID_RECOMPUTE_MODES.map(value => ({ value, label: tr.t(`recompute.${value}`) })),
          value => this.changeGrid({ recompute: value as GridRecompute }),
          this.disabled,
        )}
      </div>,

      grid.recompute === 'multipass' && (
        <div class="pc-settings__multipass" data-testid="multipass">
          <div class="pc-settings__field">
            {this.labelWithHelp(tr.t('grid.adapt'), tr.t('grid.adaptHint'))}
            {this.select(
              'adapt',
              tr.t('grid.adapt'),
              multipass.adapt,
              GRID_ADAPT_MODES.map(value => ({ value, label: tr.t(`adapt.${value}`) })),
              value => this.changeGrid({ multipass: { adapt: value as GridAdapt } }),
              this.disabled,
            )}
          </div>

          <div class="pc-settings__range">
            <div class="pc-settings__range-head">
              <div class="pc-settings__label-row">
                <span class="pc-settings__label">{tr.t('grid.cleanTolerance')}</span>
                {this.help(tr.t('grid.cleanTolerance'), tr.t('grid.cleanToleranceHint'))}
              </div>
              <output class="pc-settings__value">{tr.t('format.percent', { value: percent })}</output>
            </div>
            <ds-range>
              <input
                type="range"
                name="tolerance"
                min={String(tolerancePercent(LIMITS.multipassTolerance.min))}
                max={String(tolerancePercent(LIMITS.multipassTolerance.max))}
                step="1"
                aria-label={tr.t('grid.cleanTolerance')}
                aria-valuetext={tr.t('format.percent', { value: percent })}
                value={String(percent)}
                disabled={this.disabled}
                onInput={(event: Event) => this.changeGrid({ multipass: { tolerance: toleranceOfPercent(Number((event.currentTarget as HTMLInputElement).value)) } })}
              />
            </ds-range>
          </div>

          <div class="pc-settings__field">
            {this.labelWithHelp(tr.t('grid.maxPasses'), tr.t('grid.maxPassesHint'))}
            {/* Labelled by the line above, which carries the help. */}
            <ds-field>
              <input
                type="number"
                name="maxPasses"
                aria-label={tr.t('grid.maxPasses')}
                min={String(LIMITS.multipassPasses.min)}
                max={String(LIMITS.multipassPasses.max)}
                step="1"
                inputMode="numeric"
                value={String(multipass.maxPasses)}
                disabled={this.disabled}
                onChange={(event: Event) => {
                  const input = event.currentTarget as HTMLInputElement;
                  const value = numberOf(input);
                  if (value === undefined) {
                    input.value = String(multipass.maxPasses);
                    return;
                  }
                  // The options hold an integer within the limits: the field shows what they will hold.
                  const next = Math.min(LIMITS.multipassPasses.max, Math.max(LIMITS.multipassPasses.min, Math.round(value)));
                  if (next !== value) input.value = String(next);
                  this.changeGrid({ multipass: { maxPasses: next } });
                }}
              />
            </ds-field>
          </div>

          <div class="pc-settings__field">
            {this.labelWithHelp(tr.t('grid.extra'), tr.t('grid.extraHint'))}
            {this.select(
              'extra',
              tr.t('grid.extra'),
              multipass.extra,
              GRID_EXTRA_MODES.map(value => ({ value, label: tr.t(`extra.${value}`) })),
              value => this.changeGrid({ multipass: { extra: value as GridExtra } }),
              this.disabled,
            )}
          </div>

          {status && (
            <p class={{ 'pc-settings__detection': true, '--low': status.warn }} role="status" aria-label={tr.t('grid.multipass.status.label')} data-testid="multipass-status">
              <span>{status.passes}</span>
              <span>{status.unclean}</span>
              <span>{status.size}</span>
              {status.inserted && <span>{status.inserted}</span>}
            </p>
          )}
        </div>
      ),
    ];
  }

  private get userPreset(): Preset | undefined {
    const preset = this.presets.find(p => p.id === this.presetId);
    return preset && !isBuiltinId(preset.id) ? preset : undefined;
  }

  private openDialog(dialog: 'save' | 'rename' | 'delete') {
    dismissTooltips(this.host);
    this.dialog = dialog;
    this.nameError = null;
    this.focusDialogOn = dialog === 'delete' ? 'cancel' : 'field';
  }

  private closeDialog() {
    this.dialog = null;
    this.nameError = null;
  }

  private submitName() {
    const name = this.nameInput?.value ?? '';
    const user = this.presets.filter(p => !isBuiltinId(p.id));
    // The same checks as the editor's, so that the message shows here and the dialog stays open on a refusal.
    const verdict = this.dialog === 'rename' && this.userPreset ? renamePreset(user, this.userPreset.id, name) : addPreset(user, name, this.options);
    if (!verdict.ok) {
      this.nameError = verdict.error;
      this.focusDialogOn = 'field';
      return;
    }
    if (this.dialog === 'rename' && this.userPreset) this.pcPresetRename.emit({ id: this.userPreset.id, name });
    else this.pcPresetSave.emit(name);
    this.closeDialog();
  }

  private confirmDeletion() {
    const user = this.userPreset;
    this.closeDialog();
    if (!user) return;
    // The deleted preset leaves the menu, and the buttons of a preset go: the focus goes to the menu.
    this.refocus = 'preset';
    this.pcPresetDelete.emit(user.id);
  }

  /** A button with an icon only: named for assistive technologies (`label`), and by a tooltip for the pointer and the keyboard. */
  private iconButton(icon: string, label: string, action: 'save' | 'rename' | 'delete', disabled = false) {
    return (
      <ds-tooltip has-arrow position={'top-right' as HTMLDsTooltipElement['position']}>
        <ds-trigger type="button" mods="stl-3,sm,icon" label={label} disabled={disabled} data-action={`preset-${action}`} onClick={() => this.openDialog(action)}>
          <ds-icon type={icon}></ds-icon>
        </ds-trigger>
        <span slot="message">{label}</span>
      </ds-tooltip>
    );
  }

  private renderDialog() {
    const { dialog, tr } = this;
    if (!dialog) return null;
    const common = { name: `preset-${dialog}`, cancelLabel: tr.t('grid.cancel'), onCancel: () => this.closeDialog() };
    if (dialog === 'delete') {
      const user = this.userPreset;
      if (!user) return null;
      return (
        <Dialog
          {...common}
          heading={tr.t('grid.deleteTitle')}
          message={tr.t('grid.deleteMessage', { name: user.name })}
          danger
          confirmLabel={tr.t('grid.deleteConfirm')}
          onConfirm={() => this.confirmDeletion()}
        />
      );
    }
    const rename = dialog === 'rename';
    return (
      <Dialog
        {...common}
        heading={tr.t(rename ? 'grid.renameTitle' : 'grid.saveTitle')}
        confirmLabel={tr.t(rename ? 'grid.renameConfirm' : 'grid.save')}
        onConfirm={() => this.submitName()}
      >
        <ds-field label={rename ? tr.t('grid.newName') : tr.t('grid.presetName')} hint={rename ? undefined : tr.t('grid.presetNameHint')}>
          <input
            type="text"
            maxLength={40}
            autocomplete="off"
            value={rename ? (this.userPreset?.name ?? '') : ''}
            aria-invalid={this.nameError ? 'true' : undefined}
            ref={element => (this.nameInput = element)}
            onInput={() => {
              if (this.nameError) this.nameError = null;
            }}
          />
        </ds-field>
        {this.nameError && (
          <p class="pc-dialog__error" role="alert">
            {presetErrorMessage(this.nameError, tr)}
          </p>
        )}
      </Dialog>
    );
  }

  private renderPresets() {
    const { presets, presetId, tr } = this;
    const entries: SelectEntry[] = [
      { value: '', label: tr.t('grid.presetCustom') },
      ...presets.map(p => ({ value: p.id, label: isBuiltinId(p.id) ? presetLabel(p, tr) : tr.t('grid.presetUser', { name: p.name }) })),
    ];
    const user = this.userPreset;
    return (
      <div class="pc-settings__presets">
        <div class="pc-settings__field">
          <span class="pc-settings__label">{tr.t('grid.preset')}</span>
          <div class="pc-settings__preset-row">
            <div class="pc-settings__preset-select">
              {this.select('preset', tr.t('grid.preset'), presetId ?? '', entries, value => {
                if (value) this.pcPresetApply.emit(value);
              })}
            </div>
            {this.iconButton('save', tr.t('grid.saveAs'), 'save')}
            {this.iconButton('edit', tr.t('grid.rename'), 'rename', !user)}
            {this.iconButton('delete', tr.t('grid.delete'), 'delete', !user)}
          </div>
        </div>
        {this.renderDialog()}
      </div>
    );
  }

  private renderBackground() {
    const { background } = this.options;
    const mode = background.mode;
    const point = background.point;
    const { tr } = this;
    return (
      <div class="pc-settings__group">
        <span class="pc-settings__label">{tr.t('grid.background')}</span>
        {this.select(
          'background-mode',
          tr.t('grid.backgroundMode'),
          mode,
          BACKGROUND_MODES.map(value => ({ value, label: tr.t(`background.${value}`) })),
          value => this.change({ background: { mode: value as BackgroundMode } }),
          this.disabled,
        )}

        {mode === 'color' && (
          <ds-field label={tr.t('grid.backgroundColors')} hint={tr.t('grid.backgroundColorsHint')}>
            <input
              type="text"
              autocomplete="off"
              spellcheck={false}
              placeholder="#00ff00, #ffffff"
              value={formatColorList(background.colors)}
              disabled={this.disabled}
              onChange={(event: Event) => {
                const input = event.currentTarget as HTMLInputElement;
                const colors = parseColorList(input.value);
                // An invalid text goes back to the colours in the options.
                if (colors) this.change({ background: { colors } });
                else input.value = formatColorList(background.colors);
              }}
            />
          </ds-field>
        )}

        {mode === 'point' && (
          <div class="pc-settings__detect">
            <ds-trigger type="button" mods={this.picking ? 'stl-1,sm' : 'stl-2,sm'} disabled={this.disabled} onClick={() => this.pcBackgroundPick.emit(!this.picking)}>
              {this.picking ? tr.t('grid.pickCancel') : tr.t('grid.pickStart')}
            </ds-trigger>
            <p class="pc-settings__detection" role="status" data-testid="background-point">
              {this.picking ? tr.t('grid.picking') : point ? tr.t('grid.point', { x: point.x, y: point.y }) : tr.t('grid.noPoint')}
            </p>
          </div>
        )}

        {mode !== 'off' && (
          <div class="pc-settings__range">
            <div class="pc-settings__range-head">
              <span class="pc-settings__label">{tr.t('grid.tolerance')}</span>
              <output class="pc-settings__value">{background.tolerance}</output>
            </div>
            <ds-range>
              <input
                type="range"
                min="0"
                max="255"
                step="1"
                aria-label={tr.t('grid.tolerance')}
                value={String(background.tolerance)}
                disabled={this.disabled}
                onInput={(event: Event) => this.change({ background: { tolerance: Number((event.currentTarget as HTMLInputElement).value) } })}
              />
            </ds-range>
          </div>
        )}

        {mode !== 'off' && (
          <label class="pc-settings__choice">
            <ds-toggle
              type="switch"
              checked={background.connectedOnly}
              disabled={this.disabled}
              onToggle={(event: Event) => this.change({ background: { connectedOnly: (event as CustomEvent<{ checked: boolean }>).detail.checked } })}
            ></ds-toggle>
            <span>{tr.t('grid.connectedOnly')}</span>
          </label>
        )}
      </div>
    );
  }

  render() {
    const { options, detection, tr } = this;
    const summary = detection && summarizeDetection(detection, tr, options.grid.wholePixels);
    return (
      <Host class="pc-settings">
        {this.renderPresets()}

        <div class="pc-settings__detect">
          <ds-tooltip has-arrow>
            <ds-trigger type="button" mods="stl-2,sm" disabled={this.disabled} onClick={() => this.pcAutoDetect.emit()}>
              {tr.t('grid.detect')}
            </ds-trigger>
            <span slot="message">{tr.t('grid.detectHint')}</span>
          </ds-tooltip>
          {summary && (
            <p class={{ 'pc-settings__detection': true, '--low': summary.low }} role="status" data-testid="detection">
              <span>{summary.grid}</span>
              <span>{summary.confidence}</span>
              {summary.low && <span>{tr.t('grid.detection.low')}</span>}
            </p>
          )}
          {summary?.low && options.grid.recompute !== 'multipass' && (
            <div class="pc-settings__suggestion" data-testid="multipass-suggestion">
              <span>{tr.t('grid.detection.suggestMultipass')}</span>
              <ds-trigger type="button" mods="stl-2,sm" disabled={this.disabled} onClick={() => this.changeGrid({ recompute: 'multipass' })}>
                {tr.t('grid.detection.tryMultipass')}
              </ds-trigger>
            </div>
          )}
        </div>

        {this.numberField(tr.t('grid.pixelSize'), 'pixelSize', 1, 'px')}
        <div class="pc-settings__row">
          {this.numberField(tr.t('grid.offsetX'), 'offsetX', 0, 'px')}
          {this.numberField(tr.t('grid.offsetY'), 'offsetY', 0, 'px')}
        </div>

        {this.renderGridRecompute()}

        <div class="pc-settings__field">
          <span class="pc-settings__label">{tr.t('grid.sampling')}</span>
          {this.select(
            'sampling',
            tr.t('grid.sampling'),
            options.samplingMode,
            SAMPLING_MODES.map(value => ({ value, label: tr.t(`sampling.${value}`) })),
            value => this.change({ samplingMode: value as SamplingMode }),
            this.disabled,
          )}
        </div>

        <div class="pc-settings__field">
          <span class="pc-settings__label">{tr.t('grid.metric')}</span>
          {this.select(
            'metric',
            tr.t('grid.metric'),
            options.metric,
            COLOR_METRIC_NAMES.map(value => ({ value, label: tr.t(`metric.${value}`) })),
            value => this.change({ metric: value as ColorMetricName }),
            this.disabled,
          )}
        </div>

        <div class="pc-settings__range">
          <div class="pc-settings__range-head">
            <span class="pc-settings__label">{tr.t('grid.alphaThreshold')}</span>
            <output class="pc-settings__value">{options.alphaThreshold}</output>
          </div>
          <ds-range>
            <input
              type="range"
              min="0"
              max="255"
              step="1"
              aria-label={tr.t('grid.alphaThreshold')}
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
          <span>{tr.t('grid.despeckle')}</span>
        </label>

        <label class="pc-settings__choice">
          <ds-toggle
            type="switch"
            checked={options.cleanup.pixelPerfect}
            disabled={this.disabled}
            onToggle={(event: Event) => this.change({ cleanup: { pixelPerfect: (event as CustomEvent<{ checked: boolean }>).detail.checked } })}
          ></ds-toggle>
          <span>{tr.t('grid.pixelPerfect')}</span>
        </label>

        {this.renderBackground()}
      </Host>
    );
  }
}
