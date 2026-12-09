// The keyboard rule of the dialogs, free of the DOM so that Vitest can run it.

/** What a key press is made on: the tag of its target, and the `type` of an input. */
export interface KeyTarget {
  tagName: string;
  type?: string;
}

/** Input types where Enter does something of its own, or nothing a person would take for "OK". */
const OWN_ENTER = new Set(['color', 'checkbox', 'radio', 'range', 'file', 'button', 'submit', 'reset']);

/**
 * Whether Enter confirms the dialog: in a text-like field, and not while an input method is composing (Enter then picks the
 * candidate). In a button, Enter activates the button itself; in a colour picker or a range, it is the control's own key.
 */
export function confirmsOnEnter(key: string, composing: boolean, target: KeyTarget): boolean {
  if (key !== 'Enter' || composing || target.tagName.toLowerCase() !== 'input') return false;
  return !OWN_ENTER.has((target.type ?? 'text').toLowerCase());
}
