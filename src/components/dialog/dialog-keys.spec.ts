import { describe, expect, it } from 'vitest';
import { confirmsOnEnter } from './dialog-keys';

describe('confirmsOnEnter', () => {
  it('confirms from a text field', () => {
    expect(confirmsOnEnter('Enter', false, { tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(confirmsOnEnter('Enter', false, { tagName: 'input' })).toBe(true);
    expect(confirmsOnEnter('Enter', false, { tagName: 'INPUT', type: 'number' })).toBe(true);
  });

  it('ignores the other keys', () => {
    expect(confirmsOnEnter('Escape', false, { tagName: 'INPUT', type: 'text' })).toBe(false);
    expect(confirmsOnEnter('a', false, { tagName: 'INPUT', type: 'text' })).toBe(false);
  });

  it('leaves Enter to an input method that composes', () => {
    expect(confirmsOnEnter('Enter', true, { tagName: 'INPUT', type: 'text' })).toBe(false);
  });

  it('leaves Enter to the controls that have their own use of it', () => {
    for (const type of ['color', 'checkbox', 'radio', 'range', 'file', 'button', 'submit']) {
      expect(confirmsOnEnter('Enter', false, { tagName: 'INPUT', type }), type).toBe(false);
    }
    expect(confirmsOnEnter('Enter', false, { tagName: 'BUTTON' })).toBe(false);
    expect(confirmsOnEnter('Enter', false, { tagName: 'DS-TRIGGER' })).toBe(false);
    expect(confirmsOnEnter('Enter', false, { tagName: 'TEXTAREA' })).toBe(false);
  });
});
