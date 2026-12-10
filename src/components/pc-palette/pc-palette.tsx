import { Component, Element, Event, Host, Method, Prop, State, Watch, forceUpdate, h } from '@stencil/core';
import type { EventEmitter } from '@stencil/core';
// The dot-stash components the palette renders (see the note in pc-editor.tsx).
import 'dot-stash/components/ds-badge.js';
import 'dot-stash/components/ds-field.js';
import 'dot-stash/components/ds-range.js';
import 'dot-stash/components/ds-select.js';
import 'dot-stash/components/ds-toggle.js';
import 'dot-stash/components/ds-tooltip.js';
import 'dot-stash/components/ds-trigger.js';
import type { PaletteSource, ProcessResult, Rgb } from '../../engine';
import { getTranslator, onLocalesChange } from '../../i18n';
import type { PcLocale, PcMessages, PcTranslator } from '../../i18n';
import { Dialog, dismissTooltips, focusDialog } from '../dialog/dialog';
import { PALETTE_FORMATS, buildExportFile, downloadFile } from '../settings/export-state';
import type { ExportFile } from '../settings/export-state';
import type { PaletteFormat } from '../../engine';
import {
  PaletteImportError,
  RANGE_MIN,
  addColor,
  createPaletteSettings,
  entryForPick,
  importPaletteFile,
  keepSelection,
  mergeEntries,
  parseHexColor,
  pendingEditCount,
  rangeMax,
  readableOn,
  recolor,
  removeEntry,
  resetEntry,
  retiredColors,
  setLocked,
  swatchName,
  swatchUsage,
  swatchesOf,
  toHex,
  withLimitHostColors,
  withMaxColors,
  withSource,
  withoutEdits,
} from './palette-model';
import type { PaletteHighlightDetail, PaletteSettings, PickedColor, Swatch } from './palette-model';

/**
 * What a render moves the keyboard focus to once the element is there (an added colour only exists when the engine has
 * answered, a deleted one is gone then): the selected swatch (or the first), a given swatch, or the swatch that took the
 * place of a deleted one (the last when it was the last, the Add button when none is left).
 */
type PendingFocus = { kind: 'selected' } | { kind: 'swatch'; id: string; until: number } | { kind: 'after-delete'; index: number; count: number; until: number };

/** How long (ms) a focus request waits for the engine result it depends on. */
const FOCUS_WAIT = 3000;

/** The dialog that is open: a colour to add or to edit (`hex` is the one it starts with), or the confirmation of an action. */
type PaletteDialog = { kind: 'add'; hex: string } | { kind: 'edit' | 'delete' | 'reset'; id: string } | { kind: 'resetAll' };

const SOURCES: readonly { value: PaletteSource; needsHost: boolean }[] = [
  { value: 'auto', needsHost: false },
  { value: 'host', needsHost: true },
  { value: 'seeded', needsHost: true },
];

/** What the import of a palette file failed with: the reason (a `PaletteImportError` code, or unreadable) and the file. */
interface ImportFailure {
  code: PaletteImportError['code'] | 'unreadable';
  fileName: string;
  format?: string;
}

/**
 * The palette of the result as a panel: where the palette comes from (the image, or a palette of the host or of a file),
 * how many colours it has, and one swatch per colour with its share of the image and its state (locked, recoloured,
 * added). A swatch can be recoloured (colour picker or hex), locked, deleted, reset or merged into another, and a colour
 * can be added; a colour that was deleted or merged can be brought back.
 *
 * It holds no engine state: the editor gives it the engine options it owns (`settings`) and the `result` computed from
 * them, and applies the new settings it sends in `pcPaletteChange`. Hovering (or focusing) a swatch sends
 * `pcPaletteHighlight`, so that the view can show where the colour is used; `selectPicked()` selects the swatch of a pixel
 * picked in the view.
 *
 * The questions of the panel are dialogs (`ds-modal`, see `../dialog/dialog.tsx`): the colour to add, the new value of a
 * colour, and the confirmation of a deletion or of a reset. The panel also exports the palette as a file (`.gpl`, `.hex`
 * or `.pal`), below the button that undoes the edits.
 *
 * Keyboard: Tab reaches the grid of swatches; the arrow keys, Home and End move between swatches; Enter or Space selects
 * one (or, while merging, chooses the colour to merge into); Escape stops a merge (the first Escape only closes the bubble of
 * the swatch when it is shown: that is how ds-tooltip dismisses its message).
 *
 * It renders in the light DOM like the rest of the editor, with no id of its own and no listener on the window or the
 * document.
 */
@Component({
  tag: 'pc-palette',
  styleUrl: 'pc-palette.scss',
  shadow: false,
})
export class PcPalette {
  @Element() host!: HTMLElement;

  /** The palette options of the engine: the colour budget, the source, the host colours and the edits. */
  @Prop() settings: PaletteSettings = createPaletteSettings();

  /** What the engine made with `settings`: the palette to show (and the edits it could not apply). */
  @Prop() result?: ProcessResult;

  /** Base name of the exported palette files, without extension. */
  @Prop() basename: string = 'pixelclean';

  /** The language of the panel: `'auto'` (the languages of the browser), `'fr'`, `'en'` or a registered one. The editor sets it. */
  @Prop() locale: PcLocale = 'auto';

  /** Messages over those of the language (see `PcMessages`). The editor sets it. */
  @Prop() messages?: PcMessages;

  /** The user changed the palette: the new settings to give to the engine. */
  @Event() pcPaletteChange!: EventEmitter<PaletteSettings>;

  /** The pointer or the focus is on a swatch (`id`), or left it (`null`): the view can show where that colour is used. */
  @Event() pcPaletteHighlight!: EventEmitter<PaletteHighlightDetail>;

  /**
   * A palette file is ready: the detail is the file (`kind`, `filename`, `mime`, `data`, `blob`). Cancelable: when the host
   * calls `preventDefault()`, the component does not download it.
   */
  @Event({ cancelable: true }) pcExport!: EventEmitter<ExportFile>;

  @State() selectedId: string | null = null;
  /** The dialog that is open, if any. */
  @State() dialog: PaletteDialog | null = null;
  /** The colour dialog was asked a colour that is not one: shown under its field. */
  @State() colorError = false;
  /** The format of the exported palette file. */
  @State() paletteFormat: PaletteFormat = 'gpl';
  /** The entry being merged into another one: the next swatch chosen is the destination. */
  @State() mergeFromId: string | null = null;
  /** A colour picked in the image that is not in the palette, which "Ajouter" adds. */
  @State() pickedRgb: Rgb | null = null;
  /** Text for the screen readers, in a polite live region. */
  @State() announcement = '';
  /** The last import of a palette file failed: shown until the next import. */
  @State() importError: ImportFailure | null = null;
  /** The name of the imported palette file, and the host colours it set (to know whether they are still those). */
  @State() imported: { name: string; signature: string } | null = null;

  private highlightId: string | null = null;
  private pendingFocus: PendingFocus | null = null;
  private fileInput?: HTMLInputElement;
  /** The fields of the colour dialog (read when it is confirmed, kept in step with each other as the user types). */
  private hexInput?: HTMLInputElement;
  private pickerInput?: HTMLInputElement;
  /** The next render moves the focus into the dialog: to its field (the colour), or to its cancel button (a confirmation). */
  private focusDialogOn: 'field' | 'cancel' | null = null;
  private rangeElement?: HTMLDsRangeElement;
  private gridElement?: HTMLElement;

  private stopLocales?: () => void;

  connectedCallback() {
    // A language registered or changed in the browser: the messages may have changed.
    this.stopLocales = onLocalesChange(() => forceUpdate(this));
  }

  disconnectedCallback() {
    this.stopLocales?.();
    this.setHighlight(null);
  }

  private get tr(): PcTranslator {
    return getTranslator(this.locale, this.messages);
  }

  componentDidRender() {
    // The range follows the value of its input, which a script set (the budget went up with an added colour).
    void this.rangeElement?.refresh();
    this.syncSourceSelect();
    this.applyPendingFocus();
    if (this.focusDialogOn && this.dialog) {
      focusDialog(this.host, `palette-${this.dialog.kind}`, this.focusDialogOn);
      this.focusDialogOn = null;
    }
  }

  /**
   * The box of a `ds-select` only follows the changes of its native select made by the user. When the source changes
   * otherwise (the host sets its palette, a file is imported), the select is made to say so.
   */
  private syncSourceSelect() {
    const select = this.host.querySelector<HTMLSelectElement>('ds-select[data-source] select');
    if (!select) return;
    if (select.value !== this.settings.palette.source) select.value = this.settings.palette.source;
    const label = select.selectedOptions[0]?.textContent;
    const shown = this.host.querySelector('ds-select[data-source] .ds-select__label')?.textContent;
    // The same `change` as the user's: the box reads the selected option (`onSource` ignores it, nothing changed).
    if (label && shown !== undefined && shown !== label) select.dispatchEvent(new CustomEvent('change', { bubbles: true }));
  }

  /** Moves the focus where the last action asked for, as soon as its target is rendered (else after the next render). */
  private applyPendingFocus() {
    const pending = this.pendingFocus;
    if (!pending) return;
    const buttons = this.swatchButtons();
    if (pending.kind === 'selected') {
      this.pendingFocus = null;
      this.focusSwatch(this.selectedId ?? undefined);
      return;
    }
    if (Date.now() > pending.until) {
      this.pendingFocus = null;
      return;
    }
    if (pending.kind === 'swatch') {
      const button = buttons.find(b => b.dataset.swatch === pending.id);
      if (!button) return;
      this.pendingFocus = null;
      this.focusQuietly(button);
      return;
    }
    // The colour is not gone yet: the engine has not answered.
    if (buttons.length >= pending.count) return;
    this.pendingFocus = null;
    const next = buttons[Math.min(pending.index, buttons.length - 1)];
    this.focusQuietly(next ?? this.host.querySelector<HTMLElement>('[data-action="add"]'));
  }

  /**
   * Focuses an element without leaving a tooltip open: the bubble of a swatch that took the focus would cover the controls
   * above it (the Add button), and the swatch is named by its label anyway. A dialog that has just closed gives the focus
   * back to its opener a moment later: while the focus is still in the panel (or nowhere), it is set again, for a few frames.
   */
  private focusQuietly(element: HTMLElement | null | undefined, frames = 6) {
    if (!element) return;
    element.focus();
    dismissTooltips(this.host);
    if (frames <= 0) return;
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active === element || !element.isConnected) return;
      if (active === document.body || (active && this.host.contains(active))) this.focusQuietly(element, frames - 1);
    });
  }

  private swatchButtons(): HTMLButtonElement[] {
    return Array.from(this.gridElement?.querySelectorAll<HTMLButtonElement>('[data-swatch]') ?? []);
  }

  @Watch('result')
  onResultChange() {
    const palette = this.result?.palette ?? [];
    this.selectedId = keepSelection(palette, this.selectedId);
    if (this.mergeFromId && !palette.some(e => e.id === this.mergeFromId)) this.mergeFromId = null;
    // The colour a dialog is about is gone (the host changed the palette): the question has no object any more.
    if (this.dialog && 'id' in this.dialog && !palette.some(e => e.id === (this.dialog as { id: string }).id)) this.closeDialog();
    // The highlighted entry may be gone (deleted, merged): the view must not keep dimming for it.
    if (this.highlightId && !palette.some(e => e.id === this.highlightId)) this.setHighlight(null);
  }

  /**
   * Selects the swatch of a pixel picked in the view (`pcPickColor`): the one of its palette index, or, for a pixel of the
   * source, the nearest in colour. A colour of the source that is not in the palette can then be added.
   */
  @Method()
  async selectPicked(pick: PickedColor) {
    const palette = this.result?.palette ?? [];
    const entry = entryForPick(palette, pick);
    this.pickedRgb = pick.paletteIndex === undefined && pick.alpha >= 128 ? pick.rgb : null;
    if (!entry) return;
    this.selectedId = entry.id;
    this.announce(this.tr.t('palette.announce.selected', { hex: entry.hex.toUpperCase() }));
    // The swatch scrolls into view without taking the focus away from the view.
    this.host.querySelector(`[data-swatch="${CSS.escape(entry.id)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // State helpers

  private get swatches(): Swatch[] {
    return swatchesOf(this.result, this.settings, this.tr);
  }

  private get selected(): Swatch | undefined {
    return this.swatches.find(s => s.id === this.selectedId);
  }

  private commit(settings: PaletteSettings, message?: string) {
    this.pcPaletteChange.emit(settings);
    if (message) this.announce(message);
  }

  private announce(message: string) {
    // The same message twice in a row would not be read again.
    this.announcement = message === this.announcement ? `${message}\u00a0` : message;
  }

  private setHighlight(id: string | null) {
    if (this.highlightId === id) return;
    this.highlightId = id;
    this.pcPaletteHighlight.emit({ id });
  }

  /** Keeps the bubble of a swatch inside the panel: it opens towards the inside when the swatch is near an edge. */
  private placeTooltip(event: Event) {
    const tooltip = (event.currentTarget as Element).closest('ds-tooltip');
    if (!tooltip) return;
    const swatch = (event.currentTarget as Element).getBoundingClientRect();
    const panel = this.host.getBoundingClientRect();
    // Half the width of the bubble (--ds-tooltip-width, set by the theme on the tooltip).
    const width = parseFloat(getComputedStyle(tooltip).getPropertyValue('--ds-tooltip-width')) || 12;
    const half = (width / 2) * parseFloat(getComputedStyle(this.host).fontSize || '16');
    const center = swatch.left + swatch.width / 2;
    const position = center - panel.left < half ? 'top-left' : panel.right - center < half ? 'top-right' : 'top';
    if (tooltip.position !== position) tooltip.position = position as typeof tooltip.position;
  }

  private focusSwatch(id?: string) {
    const buttons = this.swatchButtons();
    (buttons.find(b => b.dataset.swatch === id) ?? buttons[0])?.focus();
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Source, count, import

  private readonly onSource = (event: Event) => {
    const source = (event.target as HTMLSelectElement).value as PaletteSource;
    if (source === this.settings.palette.source) return;
    this.commit(withSource(this.settings, source));
  };

  private readonly onCount = (event: Event) => {
    const value = Number((event.target as HTMLInputElement).value);
    if (!Number.isFinite(value) || value === this.settings.maxColors) return;
    this.commit(withMaxColors(this.settings, value));
  };

  private readonly onLimit = (event: CustomEvent<{ checked: boolean }>) => {
    this.commit(withLimitHostColors(this.settings, event.detail.checked));
  };

  private readonly onFile = async (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    // So that the same file can be chosen again.
    input.value = '';
    if (!file) return;
    try {
      const { settings, count, truncated } = importPaletteFile(this.settings, file.name, await file.text());
      this.importError = null;
      this.imported = { name: file.name, signature: this.signature(settings) };
      this.mergeFromId = null;
      this.selectedId = null;
      this.commit(settings, this.tr.t(truncated ? 'palette.announce.importedTruncated' : 'palette.announce.imported', { name: file.name, count }));
    } catch (error) {
      this.importError = error instanceof PaletteImportError ? { code: error.code, fileName: error.fileName, format: error.format } : { code: 'unreadable', fileName: file.name };
      this.announce(this.importErrorMessage(this.importError));
    }
  };

  private importErrorMessage({ code, fileName, format }: ImportFailure): string {
    const { tr } = this;
    if (code === 'invalid') return tr.t('palette.error.invalid', { name: fileName, format: (format ?? '').toUpperCase() });
    return tr.t(`palette.error.${code}`, { name: fileName });
  }

  private signature(settings: PaletteSettings): string {
    return settings.palette.hostColors.map(c => `${c.id}:${c.rgb.join(',')}`).join(';');
  }

  /** The palette file in use, when the host colours are still those it set. */
  private get importedName(): string | null {
    return this.imported && this.imported.signature === this.signature(this.settings) ? this.imported.name : null;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Swatches

  private readonly onSwatchClick = (swatch: Swatch) => {
    const from = this.mergeFromId && this.swatches.find(s => s.id === this.mergeFromId);
    if (from) {
      this.mergeFromId = null;
      if (from.id !== swatch.id) {
        this.selectedId = swatch.id;
        this.pendingFocus = { kind: 'selected' };
        this.commit(mergeEntries(this.settings, from.entry, swatch.entry), this.tr.t('palette.announce.mergedInto', { from: from.hex, to: swatch.hex }));
      } else {
        this.announce(this.tr.t('palette.announce.mergeCancelled'));
      }
      return;
    }
    this.selectedId = this.selectedId === swatch.id ? null : swatch.id;
  };

  private readonly onGridKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && this.mergeFromId) {
      this.cancelMerge();
      event.preventDefault();
      return;
    }
    const buttons = Array.from(this.gridElement?.querySelectorAll<HTMLButtonElement>('[data-swatch]') ?? []);
    const current = buttons.findIndex(b => b === (event.target as Element).closest('[data-swatch]'));
    if (current < 0) return;
    // The number of swatches per row: those on the first line.
    const columns = Math.max(1, buttons.filter(b => b.offsetTop === buttons[0].offsetTop).length);
    const last = buttons.length - 1;
    const target: Record<string, number> = {
      ArrowRight: Math.min(last, current + 1),
      ArrowLeft: Math.max(0, current - 1),
      ArrowDown: Math.min(last, current + columns),
      ArrowUp: Math.max(0, current - columns),
      Home: 0,
      End: last,
    };
    if (!(event.key in target) || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    buttons[target[event.key]].focus();
  };

  private cancelMerge() {
    this.mergeFromId = null;
    this.announce(this.tr.t('palette.announce.mergeCancelled'));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Actions on the selected colour

  private toggleLock() {
    const swatch = this.selected;
    if (!swatch) return;
    this.commit(setLocked(this.settings, swatch.entry, !swatch.locked), this.tr.t(swatch.locked ? 'palette.announce.unlocked' : 'palette.announce.locked', { hex: swatch.hex }));
  }

  private deleteColor(id: string) {
    const swatch = this.swatches.find(s => s.id === id);
    if (!swatch || !swatch.deletable) return;
    this.selectedId = null;
    this.pendingFocus = { kind: 'after-delete', index: this.swatches.findIndex(s => s.id === id), count: this.swatches.length, until: Date.now() + FOCUS_WAIT };
    this.commit(removeEntry(this.settings, swatch.entry), this.tr.t('palette.announce.deleted', { hex: swatch.hex }));
  }

  private resetColor(id: string) {
    const swatch = this.swatches.find(s => s.id === id);
    if (!swatch) return;
    // The button that asked is disabled once the colour has no edit: the focus goes to the grid.
    this.pendingFocus = { kind: 'selected' };
    this.commit(resetEntry(this.settings, swatch.id), this.tr.t('palette.announce.reset', { hex: swatch.hex }));
  }

  private startMerge() {
    const swatch = this.selected;
    if (!swatch) return;
    this.mergeFromId = swatch.id;
    this.pendingFocus = { kind: 'selected' };
    this.announce(this.tr.t('palette.merging', { hex: swatch.hex }));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Dialogs

  private openDialog(dialog: PaletteDialog) {
    dismissTooltips(this.host);
    this.dialog = dialog;
    this.colorError = false;
    this.focusDialogOn = dialog.kind === 'add' || dialog.kind === 'edit' ? 'field' : 'cancel';
  }

  private closeDialog() {
    this.dialog = null;
    this.colorError = false;
  }

  /** "Ajouter": asks for the colour. It starts from the picked colour, else the selected one, else a mid grey. */
  private addNewColor() {
    const rgb = this.pickedRgb ?? this.selected?.rgb ?? ([128, 128, 128] as Rgb);
    this.openDialog({ kind: 'add', hex: toHex(rgb) });
  }

  /** The user confirmed the colour dialog: the colour of its field, added or given to the colour being edited. */
  private submitColor() {
    const dialog = this.dialog;
    const rgb = parseHexColor(this.hexInput?.value ?? '');
    if (!rgb || (dialog?.kind !== 'add' && dialog?.kind !== 'edit')) {
      this.colorError = true;
      this.focusDialogOn = 'field';
      return;
    }
    this.closeDialog();
    if (dialog.kind === 'add') {
      const { settings, id } = addColor(this.settings, rgb);
      this.pickedRgb = null;
      this.selectedId = id;
      this.pendingFocus = { kind: 'swatch', id, until: Date.now() + FOCUS_WAIT };
      this.commit(settings, this.tr.t('palette.announce.added', { hex: toHex(rgb) }));
      return;
    }
    const swatch = this.swatches.find(s => s.id === dialog.id);
    // The focus goes to the edited swatch (not to the first one, nor to the button that opened the dialog).
    if (swatch) this.pendingFocus = { kind: 'swatch', id: swatch.id, until: Date.now() + FOCUS_WAIT };
    if (swatch && toHex(rgb) !== swatch.hex) this.commit(recolor(this.settings, swatch.entry, rgb));
  }

  /** The text and the picker of the colour dialog show the same colour: whichever the user changed gives it to the other. */
  private readonly onHexInput = () => {
    const rgb = parseHexColor(this.hexInput?.value ?? '');
    if (rgb && this.pickerInput) this.pickerInput.value = toHex(rgb).toLowerCase();
    this.colorError = false;
  };

  private readonly onPickerInput = () => {
    if (this.hexInput && this.pickerInput) this.hexInput.value = this.pickerInput.value.toUpperCase();
    this.colorError = false;
  };

  private renderDialog() {
    const { dialog, tr } = this;
    if (!dialog) return null;
    const common = { name: `palette-${dialog.kind}`, cancelLabel: tr.t('palette.cancel'), onCancel: () => this.closeDialog() };
    if (dialog.kind === 'add' || dialog.kind === 'edit') {
      const edit = dialog.kind === 'edit';
      const swatch = dialog.kind === 'edit' ? this.swatches.find(s => s.id === dialog.id) : undefined;
      if (dialog.kind === 'edit' && !swatch) return null;
      const hex = dialog.kind === 'add' ? dialog.hex : (swatch?.hex ?? '');
      return (
        <Dialog
          {...common}
          heading={edit ? tr.t('palette.editTitle', { hex }) : tr.t('palette.addTitle')}
          confirmLabel={edit ? tr.t('palette.editConfirm') : tr.t('palette.addConfirm')}
          onConfirm={() => this.submitColor()}
        >
          <div class="pc-palette__edit">
            <ds-field label={tr.t('palette.hexField')} class="pc-palette__hex-field">
              <input
                class="pc-palette__hex"
                type="text"
                value={hex}
                maxlength={7}
                spellcheck={false}
                autocomplete="off"
                autocapitalize="characters"
                aria-invalid={this.colorError ? 'true' : undefined}
                ref={element => (this.hexInput = element)}
                onInput={this.onHexInput}
              />
            </ds-field>
            <input
              class="pc-palette__picker"
              type="color"
              value={hex.toLowerCase()}
              aria-label={tr.t('palette.picker')}
              ref={element => (this.pickerInput = element)}
              onInput={this.onPickerInput}
            />
          </div>
          {this.colorError && (
            <p class="pc-dialog__error" role="alert">
              {tr.t('palette.hexInvalid')}
            </p>
          )}
        </Dialog>
      );
    }
    if (dialog.kind === 'resetAll') {
      return (
        <Dialog
          {...common}
          heading={tr.t('palette.resetAllTitle')}
          message={tr.t('palette.resetAllMessage')}
          danger
          confirmLabel={tr.t('palette.resetAllConfirm')}
          onConfirm={() => {
            this.closeDialog();
            this.resetAll();
          }}
        />
      );
    }
    const swatch = this.swatches.find(s => s.id === dialog.id);
    if (!swatch) return null;
    const id = dialog.id;
    const deleting = dialog.kind === 'delete';
    return (
      <Dialog
        {...common}
        heading={tr.t(deleting ? 'palette.deleteTitle' : 'palette.resetTitle', { hex: swatch.hex })}
        message={tr.t(deleting ? 'palette.deleteMessage' : 'palette.resetMessage')}
        danger
        confirmLabel={tr.t(deleting ? 'palette.deleteConfirm' : 'palette.resetConfirm')}
        onConfirm={() => {
          this.closeDialog();
          if (deleting) this.deleteColor(id);
          else this.resetColor(id);
        }}
      />
    );
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Export

  /** Builds the palette file with the colours of the result (as edited) and downloads it, unless the host takes it. */
  private exportPalette() {
    if (!this.result) return;
    const file = buildExportFile(this.result, this.paletteFormat, { scale: 1, png: 'indexed' }, this.basename);
    const proceed = this.pcExport.emit(file);
    if (!proceed.defaultPrevented) downloadFile(file);
  }

  private renderExport() {
    const { tr } = this;
    return (
      <div class="pc-palette__export">
        <div class="pc-palette__heading">
          <span class="pc-palette__title">{tr.t('palette.export')}</span>
        </div>
        <label class="pc-palette__field">
          <span class="pc-palette__label">{tr.t('export.paletteFormat')}</span>
          <ds-select
            // Rebuilt when the language changes: its box only follows the choices of the user.
            key={`palette-format/${tr.locale}`}
            label={tr.t('export.paletteFormat')}
            mods="sm"
            default-value={this.paletteFormat}
            onValueChange={(event: CustomEvent<{ selectedOption?: HTMLOptionElement }>) => {
              const value = event.detail.selectedOption?.value as PaletteFormat | undefined;
              if (value && PALETTE_FORMATS.includes(value)) this.paletteFormat = value;
            }}
          >
            {PALETTE_FORMATS.map(format => (
              <option key={format} value={format} selected={format === this.paletteFormat}>
                {tr.t(`export.format.${format}`)}
              </option>
            ))}
          </ds-select>
        </label>
        <ds-trigger type="button" mods="stl-2,sm" disabled={!this.result} onClick={() => this.exportPalette()}>
          {tr.t('export.exportPalette')}
        </ds-trigger>
      </div>
    );
  }

  private restore(id: string, hex: string) {
    this.commit(resetEntry(this.settings, id), this.tr.t('palette.announce.restored', { hex }));
  }

  private resetAll() {
    this.mergeFromId = null;
    // The button that asked is gone once the edits are: the focus goes to the grid.
    this.pendingFocus = { kind: 'selected' };
    this.commit(withoutEdits(this.settings), this.tr.t('palette.announce.resetAll'));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Rendering

  private renderSource() {
    const { palette, maxColors } = this.settings;
    const hostCount = palette.hostColors.length;
    const imported = this.importedName;
    const fixed = palette.source === 'host';
    const limited = fixed && palette.limitHostColors;
    const { tr } = this;
    const hint =
      palette.source === 'auto' && hostCount > 0
        ? `${tr.t('palette.hint.auto')} ${tr.t(imported ? 'palette.importedAvailable' : 'palette.providedAvailable', { count: hostCount })}`
        : tr.t(`palette.hint.${palette.source}`);
    const sourceLabel = (source: PaletteSource): string => (source !== 'auto' && imported ? tr.t(`palette.sourceImported.${source}`) : tr.t(`palette.source.${source}`));
    return [
      <label class="pc-palette__field">
        <span class="pc-palette__label">{tr.t('palette.sourceLabel')}</span>
        <ds-select data-source label={tr.t('palette.sourceLabel')} onChange={this.onSource}>
          {SOURCES.map(source => (
            <option key={source.value} value={source.value} selected={palette.source === source.value} disabled={source.needsHost && hostCount === 0}>
              {sourceLabel(source.value)}
            </option>
          ))}
        </ds-select>
      </label>,
      <p class="pc-palette__hint">
        {hint}
        {palette.source !== 'auto' && (
          <span> {imported ? tr.t('palette.importedCount', { name: imported, count: hostCount }) : tr.t('palette.hostCount', { count: hostCount })}</span>
        )}
      </p>,
      <div class="pc-palette__import">
        <input
          class="pc-palette__file"
          type="file"
          accept=".gpl,.hex,.pal"
          hidden
          aria-label={tr.t('palette.importLabel')}
          ref={element => (this.fileInput = element)}
          onChange={this.onFile}
        />
        <ds-trigger type="button" mods="stl-3,sm" onClick={() => this.fileInput?.click()}>
          {tr.t('palette.import')}
        </ds-trigger>
      </div>,
      this.importError && (
        <p class="pc-palette__message --error" role="alert">
          {this.importErrorMessage(this.importError)}
        </p>
      ),
      fixed && (
        <label class="pc-palette__toggle">
          <ds-toggle
            type="switch"
            checked={limited}
            // `toggle` is also the name of a DOM event with another detail: listen to it by name (the same function is added once).
            ref={element => element?.addEventListener('toggle', this.onLimit as EventListener)}
          />
          <span>{tr.t('palette.limit')}</span>
        </label>
      ),
      <label class="pc-palette__field">
        <span class="pc-palette__label">
          {tr.t('palette.count')} <output class="pc-palette__value">{maxColors}</output>
        </span>
        <ds-range ref={element => (this.rangeElement = element)}>
          <input type="range" min={RANGE_MIN} max={rangeMax(maxColors)} step="1" value={maxColors} disabled={fixed && !limited} onInput={this.onCount} />
        </ds-range>
      </label>,
    ];
  }

  private renderSwatch(swatch: Swatch, tabbable: boolean, merging: Swatch | undefined) {
    const selected = swatch.id === this.selectedId;
    const source = merging?.id === swatch.id;
    const { tr } = this;
    return (
      <ds-tooltip key={swatch.id} class="pc-palette__item" mods="swatch">
        <button
          type="button"
          class={{
            'pc-palette__swatch': true,
            'is-selected': selected,
            'is-locked': swatch.locked,
            'is-edited': swatch.edited,
            'is-added': swatch.added,
            'is-merge-source': source,
            [`is-${readableOn(swatch.rgb)}`]: true,
          }}
          style={{ '--pc-palette-swatch': swatch.hex, '--pc-palette-weight': String(swatch.weight) }}
          data-swatch={swatch.id}
          aria-pressed={selected ? 'true' : 'false'}
          aria-label={merging && !source ? tr.t('palette.mergeInto', { from: merging.hex, to: swatchName(swatch, tr) }) : swatchName(swatch, tr)}
          tabindex={tabbable ? 0 : -1}
          onClick={() => this.onSwatchClick(swatch)}
          onMouseEnter={event => {
            this.placeTooltip(event);
            this.setHighlight(swatch.id);
          }}
          onMouseLeave={() => this.setHighlight(null)}
          onFocus={event => {
            this.placeTooltip(event);
            this.setHighlight(swatch.id);
          }}
          onBlur={() => this.setHighlight(null)}
        >
          <span class="pc-palette__marks" aria-hidden="true">
            {swatch.locked && <span class="pc-palette__mark --lock" />}
            {swatch.edited && <span class="pc-palette__mark --edited" />}
            {swatch.added && <span class="pc-palette__mark --added" />}
          </span>
          {swatch.count > 0 && <span class="pc-palette__usage" aria-hidden="true" />}
        </button>
        <span class="pc-palette__percent" aria-hidden="true">
          {swatch.percent}
        </span>
        <span slot="message">
          <strong>{swatch.hex}</strong>
          <br />
          {swatchUsage(swatch, tr)}
          {(swatch.locked || swatch.edited || swatch.added) && (
            <span>
              <br />
              {[swatch.locked && tr.t('palette.state.locked'), swatch.edited && tr.t('palette.state.edited'), swatch.added && tr.t('palette.state.added')]
                .filter(Boolean)
                .join(', ')}
            </span>
          )}
        </span>
      </ds-tooltip>
    );
  }

  private renderInspector(swatch: Swatch) {
    const merging = this.mergeFromId !== null;
    const { tr } = this;
    return (
      <section class="pc-palette__inspector" key={swatch.id} aria-label={tr.t('palette.colorLabel', { hex: swatch.hex })}>
        <div class="pc-palette__summary">
          <span class="pc-palette__chip" style={{ '--pc-palette-swatch': swatch.hex }} aria-hidden="true" />
          <div class="pc-palette__summary-text">
            <strong class="pc-palette__summary-hex">{swatch.hex}</strong>
            <span class="pc-palette__summary-usage">{swatchUsage(swatch, tr)}</span>
          </div>
          <div class="pc-palette__badges">
            {swatch.locked && (
              <ds-badge type="info" mods="state">
                {tr.t('palette.state.locked')}
              </ds-badge>
            )}
            {swatch.edited && (
              <ds-badge type="warning" mods="state">
                {tr.t('palette.state.edited')}
              </ds-badge>
            )}
            {swatch.added && (
              <ds-badge type="success" mods="state">
                {tr.t('palette.state.added')}
              </ds-badge>
            )}
            {swatch.host && <ds-badge mods="state">{tr.t('palette.state.host')}</ds-badge>}
          </div>
        </div>

        <div class="pc-palette__actions" role="group" aria-label={tr.t('palette.actions')}>
          <ds-trigger type="button" mods="stl-2,sm" data-action="edit" onClick={() => this.openDialog({ kind: 'edit', id: swatch.id })}>
            <span class="pc-palette__icon --edit" aria-hidden="true" />
            {tr.t('palette.edit')}
          </ds-trigger>
          <ds-trigger type="button" mods="stl-3,sm" onClick={() => this.toggleLock()} aria-pressed={swatch.locked ? 'true' : 'false'}>
            <span class={{ 'pc-palette__icon': true, '--lock': true }} aria-hidden="true" />
            {swatch.locked ? tr.t('palette.unlock') : tr.t('palette.lock')}
          </ds-trigger>
          <ds-trigger type="button" mods="stl-3,sm" disabled={!swatch.resettable} onClick={() => this.openDialog({ kind: 'reset', id: swatch.id })}>
            <span class="pc-palette__icon --reset" aria-hidden="true" />
            {tr.t('palette.reset')}
          </ds-trigger>
          <ds-trigger type="button" mods="stl-3,sm" disabled={this.swatches.length < 2 || merging} onClick={() => this.startMerge()}>
            <span class="pc-palette__icon --merge" aria-hidden="true" />
            {tr.t('palette.merge')}
          </ds-trigger>
          <ds-trigger type="button" mods="stl-3,sm,danger" disabled={!swatch.deletable} onClick={() => this.openDialog({ kind: 'delete', id: swatch.id })}>
            <span class="pc-palette__icon --delete" aria-hidden="true" />
            {tr.t('palette.delete')}
          </ds-trigger>
        </div>
      </section>
    );
  }

  render() {
    const swatches = this.swatches;
    const selected = this.selected;
    const merging = swatches.find(s => s.id === this.mergeFromId);
    const retired = retiredColors(this.result, this.settings);
    const pending = pendingEditCount(this.result, this.settings);
    const hasEdits = this.settings.palette.edits.length > 0;
    const tabbableId = selected?.id ?? swatches[0]?.id;
    const added = this.pickedRgb ? toHex(this.pickedRgb) : null;
    const { tr } = this;

    return (
      <Host class="pc-palette">
        <div class="pc-palette__section">{this.renderSource()}</div>

        <div class="pc-palette__section">
          <div class="pc-palette__heading">
            <span class="pc-palette__title">{tr.t('palette.colors')}</span>
            <ds-badge type="info" count={swatches.length} max="999" label={tr.t('palette.colorCount', { count: swatches.length })} />
            <span class="pc-palette__spacer" />
            <ds-trigger type="button" mods="stl-2,sm" data-action="add" disabled={this.settings.maxColors >= 256} onClick={() => this.addNewColor()}>
              <span class="pc-palette__icon --add" aria-hidden="true" />
              {added ? tr.t('palette.addPicked', { hex: added }) : tr.t('palette.add')}
            </ds-trigger>
          </div>

          {swatches.length === 0 ? (
            <p class="pc-palette__empty">{tr.t('palette.empty')}</p>
          ) : (
            <div class="pc-palette__grid" role="group" aria-label={tr.t('palette.grid')} ref={element => (this.gridElement = element)} onKeyDown={this.onGridKeyDown}>
              {swatches.map(swatch => this.renderSwatch(swatch, swatch.id === tabbableId, merging))}
            </div>
          )}

          {merging && (
            <p class="pc-palette__message --merge" role="status">
              <span>{tr.rich('palette.merging', { hex: <strong>{merging.hex}</strong> })}</span>
              <ds-trigger type="button" mods="stl-3,xs" onClick={() => this.cancelMerge()}>
                {tr.t('palette.cancel')}
              </ds-trigger>
            </p>
          )}

          {selected && this.renderInspector(selected)}
        </div>

        <div class="pc-palette__section">
          {retired.length > 0 && (
            <div class="pc-palette__retired">
              <div class="pc-palette__heading">
                <span class="pc-palette__title">{tr.t('palette.retired')}</span>
                <ds-badge count={retired.length} label={tr.t('palette.retiredCount', { count: retired.length })} />
              </div>
              <ul class="pc-palette__retired-list">
                {retired.map(color => (
                  <li key={color.id} class="pc-palette__retired-item">
                    <span class="pc-palette__chip --small" style={{ '--pc-palette-swatch': color.hex }} aria-hidden="true" />
                    <span class="pc-palette__retired-text">
                      <strong>{color.hex}</strong>
                      <span>{color.kind === 'merged' ? (color.into ? tr.t('palette.mergedInto', { hex: color.into.hex }) : tr.t('palette.merged')) : tr.t('palette.deleted')}</span>
                    </span>
                    <ds-trigger type="button" mods="stl-3,xs" label={tr.t('palette.restoreLabel', { hex: color.hex })} onClick={() => this.restore(color.id, color.hex)}>
                      {tr.t('palette.restore')}
                    </ds-trigger>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {pending > 0 && <p class="pc-palette__hint">{tr.t('palette.pending', { count: pending })}</p>}
          {hasEdits && (
            <ds-trigger type="button" mods="stl-3,sm" data-action="reset-all" onClick={() => this.openDialog({ kind: 'resetAll' })}>
              {tr.t('palette.resetAll')}
            </ds-trigger>
          )}
          {this.renderExport()}
        </div>

        {this.renderDialog()}

        <p class="ds-visually-hidden" role="status" aria-live="polite">
          {this.announcement}
        </p>
      </Host>
    );
  }
}
