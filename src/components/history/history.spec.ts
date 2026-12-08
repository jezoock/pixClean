import { describe, expect, it } from 'vitest';
import { COALESCE_MS, canRedo, canUndo, createHistory, historyShortcut, isTypingTarget, record, redo, reset, undo } from './history';

const key = (k: string, extra: Partial<Parameters<typeof historyShortcut>[0]> = {}) => ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...extra });

describe('history', () => {
  it('records, undoes and redoes snapshots', () => {
    let h = createHistory(0);
    expect(canUndo(h)).toBe(false);
    h = record(h, 1, 0);
    h = record(h, 2, 10_000);
    expect([h.past, h.present]).toEqual([[0, 1], 2]);
    h = undo(h);
    expect([h.present, canUndo(h), canRedo(h)]).toEqual([1, true, true]);
    h = redo(h);
    expect(h.present).toBe(2);
    expect(redo(h)).toBe(h);
    expect(undo(createHistory(5)).present).toBe(5);
  });

  it('ignores a change equal to the present', () => {
    const h = createHistory({ a: 1 });
    expect(record(h, { a: 1 }, 5)).toBe(h);
  });

  it('clears the redo stack when recording after an undo', () => {
    let h = record(record(createHistory(0), 1, 0), 2, 5000);
    h = undo(h);
    h = record(h, 9, 9000);
    expect(canRedo(h)).toBe(false);
    expect(h.present).toBe(9);
  });

  it('coalesces rapid changes of the same key into one step', () => {
    let h = record(createHistory(0), 1, 0); // first change: a step
    for (let i = 2; i <= 30; i++) h = record(h, i, i * 20, 'slider');
    // 1 was recorded without key, so the first keyed change is a step, the rest coalesce into it.
    expect(h.past).toEqual([0, 1]);
    expect(h.present).toBe(30);
    expect(undo(h).present).toBe(1);
  });

  it('keeps coalescing while the changes follow each other (the window slides)', () => {
    let h = record(createHistory(0), 1, 0, 'k');
    h = record(h, 2, COALESCE_MS - 1, 'k');
    h = record(h, 3, 2 * COALESCE_MS - 2, 'k');
    expect(h.past).toEqual([0]);
    expect(h.present).toBe(3);
  });

  it('starts a new step after a pause, with another key, or without key', () => {
    let h = record(createHistory(0), 1, 0, 'k');
    h = record(h, 2, COALESCE_MS, 'k'); // too late
    expect(h.past).toEqual([0, 1]);
    h = record(h, 3, COALESCE_MS + 1, 'other');
    expect(h.past).toEqual([0, 1, 2]);
    h = record(h, 4, COALESCE_MS + 2, null);
    h = record(h, 5, COALESCE_MS + 3, null);
    expect(h.past).toEqual([0, 1, 2, 3, 4]);
  });

  it('never coalesces with a change that was undone', () => {
    let h = record(createHistory(0), 1, 0, 'k');
    h = record(h, 2, 5000, 'k');
    h = undo(h);
    h = record(h, 3, 5001, 'k');
    expect(h.past).toEqual([0, 1]);
  });

  it('drops the step when a coalesced run comes back to its start', () => {
    let h = record(createHistory(0), 1, 0, 'k');
    h = record(h, 2, 10, 'k');
    h = record(h, 0, 20, 'k');
    expect(h.present).toBe(0);
    expect(canUndo(h)).toBe(false);
  });

  it('bounds the undo stack', () => {
    let h = createHistory(0);
    for (let i = 1; i <= 10; i++) h = record(h, i, i * 10_000, null, { limit: 3 });
    expect(h.past).toEqual([7, 8, 9]);
    expect(h.present).toBe(10);
  });

  it('resets around a new baseline', () => {
    const h = reset('x');
    expect([h.past, h.present, h.future]).toEqual([[], 'x', []]);
  });
});

describe('historyShortcut', () => {
  it('maps the undo and redo shortcuts', () => {
    expect(historyShortcut(key('z', { ctrlKey: true }))).toBe('undo');
    expect(historyShortcut(key('z', { metaKey: true }))).toBe('undo');
    expect(historyShortcut(key('Z', { ctrlKey: true, shiftKey: true }))).toBe('redo');
    expect(historyShortcut(key('z', { metaKey: true, shiftKey: true }))).toBe('redo');
    expect(historyShortcut(key('y', { ctrlKey: true }))).toBe('redo');
  });

  it('ignores other keys and combinations', () => {
    expect(historyShortcut(key('z'))).toBeNull();
    expect(historyShortcut(key('z', { ctrlKey: true, altKey: true }))).toBeNull();
    expect(historyShortcut(key('y', { metaKey: true }))).toBeNull();
    expect(historyShortcut(key('y', { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(historyShortcut(key('a', { ctrlKey: true }))).toBeNull();
  });
});

describe('isTypingTarget', () => {
  it('is true where the user types', () => {
    expect(isTypingTarget({ tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(isTypingTarget({ tagName: 'INPUT', type: 'number' })).toBe(true);
    expect(isTypingTarget({ tagName: 'input' })).toBe(true);
    expect(isTypingTarget({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTypingTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
  });

  it('is false elsewhere', () => {
    expect(isTypingTarget({ tagName: 'INPUT', type: 'range' })).toBe(false);
    expect(isTypingTarget({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(isTypingTarget({ tagName: 'BUTTON' })).toBe(false);
    expect(isTypingTarget({ tagName: 'SELECT' })).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
