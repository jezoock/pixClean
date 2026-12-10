// The dialogs of the editor: one helper around `ds-modal`, shared by the panels that ask something of the user (the name of
// a preset, a colour, the confirmation of a deletion). It replaces `window.prompt()` and `window.confirm()`: they block the
// page, cannot be styled, and are not translated by the editor.
//
// A functional component, not a component of its own: the panel that opens the dialog owns its state (what is asked, the
// draft, the refusal) and renders `<Dialog …>` with the fields as children, so that nothing needs to travel through an event.
//
//   {this.dialog && <Dialog name="delete" heading="…" message="…" danger confirmLabel="Delete" cancelLabel="Cancel" onConfirm={…} onCancel={…} />}
//
// The panel renders it only while it asks (it is shown from the start, and removed to close it).
//
// ds-modal does the accessibility: `role="dialog"` and `aria-modal`, named by the heading, described by the message, the
// focus moved in, kept in (Tab, Shift+Tab), Escape and a click on the backdrop close it, and the focus goes back to the
// element that opened it. This helper adds Enter (confirms from a field), the buttons and the field to focus.
import { h } from '@stencil/core';
import type { FunctionalComponent } from '@stencil/core';
// The dot-stash components the dialog renders (see the note in pc-editor.tsx).
import 'dot-stash/components/ds-modal.js';
import 'dot-stash/components/ds-trigger.js';
import { confirmsOnEnter } from './dialog-keys';

export interface DialogProps {
  /** Names the dialog (`data-dialog`): how a test, or the panel, finds it. */
  name: string;
  /** The title, which names the dialog for assistive technologies. */
  heading: string;
  /** A sentence under the title, which describes the dialog. */
  message?: string;
  confirmLabel: string;
  cancelLabel: string;
  /** A destructive action: the confirm button is red, and the focus starts on the cancel button, not on the confirm one. */
  danger?: boolean;
  /** The confirm button cannot be used (a field is not valid yet). */
  confirmDisabled?: boolean;
  /** The user confirmed: the confirm button, or Enter in a field. The panel closes the dialog (and acts) or shows why not. */
  onConfirm: () => void;
  /** The user gave up: Escape, a click on the backdrop or the cancel button. The panel closes the dialog. */
  onCancel: () => void;
}

/** A modal dialog with a title, a message, the fields it is given as children, and a cancel and a confirm button. */
export const Dialog: FunctionalComponent<DialogProps> = (props, children) => {
  const { name, heading, message, confirmLabel, cancelLabel, danger, confirmDisabled, onConfirm, onCancel } = props;
  return (
    <ds-modal
      shown
      class="pc-dialog"
      data-dialog={name}
      // Escape and a click on the backdrop: ds-modal hid itself, the panel forgets the dialog (removing it from the page).
      onModalClose={() => onCancel()}
    >
      <h2 slot="title" class="pc-dialog__title">
        {heading}
      </h2>
      {message && (
        <p slot="description" class="pc-dialog__message">
          {message}
        </p>
      )}
      <div
        class="pc-dialog__body"
        onKeyDown={(event: KeyboardEvent) => {
          // Enter in a text field confirms (see confirmsOnEnter).
          if (!confirmsOnEnter(event.key, event.isComposing, event.target as HTMLInputElement)) return;
          event.preventDefault();
          if (!confirmDisabled) onConfirm();
        }}
      >
        {children}
        <div class="pc-dialog__actions">
          <ds-trigger type="button" mods="stl-3,sm" data-dialog-cancel onClick={onCancel}>
            {cancelLabel}
          </ds-trigger>
          <ds-trigger type="button" mods={danger ? 'stl-3,sm,danger,solid' : 'stl-1,sm'} data-dialog-confirm disabled={confirmDisabled} onClick={onConfirm}>
            {confirmLabel}
          </ds-trigger>
        </div>
      </div>
    </ds-modal>
  );
};

/**
 * Hides the tooltips that are shown (or about to hide) in `host`. Call it when a dialog opens: a ds-tooltip handles Escape in
 * the capture phase and stops it, so the first Escape would dismiss the tooltip of the button the pointer is still over,
 * not the dialog.
 */
export function dismissTooltips(host: HTMLElement): void {
  host.querySelectorAll('ds-tooltip').forEach(tooltip => tooltip.dispatchEvent(new CustomEvent('request_tooltipHide_event')));
}

/**
 * Puts the keyboard focus where a dialog starts: its field (a text field is selected, to be typed over), else its cancel
 * button when the action is destructive, else the first control. ds-modal moves the focus into the dialog once it is shown;
 * this runs after, from the `componentDidRender()` of the panel, and tries again on the next frames: a `ds-field` shows its
 * input only after its own render.
 */
export function focusDialog(host: HTMLElement, name: string, kind: 'field' | 'cancel', retries = 10): void {
  const dialog = host.querySelector<HTMLElement>(`ds-modal[data-dialog="${name}"]`);
  const target = kind === 'field' ? dialog?.querySelector<HTMLInputElement>('.ds-field input') : dialog?.querySelector<HTMLElement>('[data-dialog-cancel]');
  if (target?.isConnected) {
    target.focus();
    if (document.activeElement === target) {
      if (target instanceof HTMLInputElement && target.type === 'text') target.select();
      return;
    }
  }
  if (retries > 0) requestAnimationFrame(() => focusDialog(host, name, kind, retries - 1));
}
