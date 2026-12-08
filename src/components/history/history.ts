/**
 * Undo/redo history of the engine options: a pure, immutable module (no DOM, no clock of its own: the time is given).
 *
 * The history keeps whole snapshots (the options are small, plain data). A change that carries the same `key` as the
 * previous one and comes within `COALESCE_MS` of it replaces the last step instead of adding one: dragging a slider sends
 * dozens of changes, and one undo takes the whole drag back.
 */

/** Steps kept in the undo stack (the oldest are dropped). */
export const HISTORY_LIMIT = 100;

/** Two changes of the same key closer than this (ms) form one step. */
export const COALESCE_MS = 600;

export interface History<T> {
  /** Snapshots before `present`, oldest first. */
  readonly past: readonly T[];
  readonly present: T;
  /** Snapshots undone, the next redo first. */
  readonly future: readonly T[];
  /** Coalescing key of the last recorded change (null: never coalesces with the next one). */
  readonly key: string | null;
  /** Time (ms) of the last recorded change. */
  readonly time: number;
}

export interface HistoryConfig<T> {
  limit?: number;
  coalesceMs?: number;
  /** Equality of two snapshots (default: same JSON). A change equal to the present is not recorded. */
  equals?: (a: T, b: T) => boolean;
}

const sameJson = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** A history that holds only `present`. */
export function createHistory<T>(present: T): History<T> {
  return { past: [], present, future: [], key: null, time: 0 };
}

export const canUndo = (history: History<unknown>): boolean => history.past.length > 0;
export const canRedo = (history: History<unknown>): boolean => history.future.length > 0;

/**
 * Records `next` as the new present. Does nothing when it equals the present. With the same `key` as the last change
 * and within the coalescing window, it replaces the present without adding a step (the window slides: it runs from the
 * last change). Recording clears the redo stack.
 */
export function record<T>(history: History<T>, next: T, time: number, key: string | null = null, config: HistoryConfig<T> = {}): History<T> {
  const { limit = HISTORY_LIMIT, coalesceMs = COALESCE_MS, equals = sameJson } = config;
  if (equals(history.present, next)) return history;
  const coalesce = key !== null && key === history.key && history.past.length > 0 && history.future.length === 0 && time - history.time < coalesceMs;
  if (coalesce) {
    // Back to where the step started: the whole run becomes no step at all.
    const start = history.past[history.past.length - 1];
    if (equals(start, next)) return { past: history.past.slice(0, -1), present: next, future: [], key: null, time };
    return { ...history, present: next, key, time };
  }
  const past = [...history.past, history.present];
  return { past: past.length > limit ? past.slice(past.length - limit) : past, present: next, future: [], key, time };
}

/** One step back (no-op without a past). The next change never coalesces with the one undone. */
export function undo<T>(history: History<T>): History<T> {
  if (!canUndo(history)) return history;
  const past = history.past.slice(0, -1);
  return { past, present: history.past[history.past.length - 1], future: [history.present, ...history.future], key: null, time: 0 };
}

/** One step forward (no-op without a future). */
export function redo<T>(history: History<T>): History<T> {
  if (!canRedo(history)) return history;
  const [present, ...future] = history.future;
  return { past: [...history.past, history.present], present, future, key: null, time: 0 };
}

/** A new baseline: the history is emptied around `present` (a new image, for instance). */
export function reset<T>(present: T): History<T> {
  return createHistory(present);
}

/** The subset of a `KeyboardEvent` the shortcuts read. */
export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** `undo` for Ctrl/Cmd+Z, `redo` for Ctrl/Cmd+Shift+Z and Ctrl+Y (Cmd+Y is the history of browsers, left alone), else null. */
export function historyShortcut(event: KeyLike): 'undo' | 'redo' | null {
  if (event.altKey || (!event.ctrlKey && !event.metaKey)) return null;
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && event.ctrlKey && !event.metaKey && !event.shiftKey) return 'redo';
  return null;
}

/** The subset of an element `isTypingTarget` reads. */
export interface TargetLike {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
}

/** Input types whose text the user edits: the browser's own undo applies there. */
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number', 'date', 'time', 'datetime-local', 'month', 'week']);

/** Whether a key event comes from a control where the user types (so Ctrl+Z belongs to that control, not to the history). */
export function isTypingTarget(target: TargetLike | null | undefined): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName?.toLowerCase();
  if (tag === 'textarea') return true;
  // An input without a type is a text input.
  return tag === 'input' && TEXT_INPUT_TYPES.has((target.type ?? 'text').toLowerCase());
}
