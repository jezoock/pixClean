import { afterEach, describe, expect, it, vi } from 'vitest';
import { availableLocales, getTranslator, normalizeLocale, onLocalesChange, registerLocale, resolveLocale, unregisterLocale } from './i18n';
import { en } from './messages/en';
import { fr } from './messages/fr';
import type { PcMessage, PcMessageKey, PcMessages } from './types';

const placeholders = (message: PcMessage): Set<string> => {
  const texts = typeof message === 'string' ? [message] : Object.values(message);
  return new Set(texts.flatMap(text => [...(text ?? '').matchAll(/\{(\w+)\}/g)].map(m => m[1])));
};

afterEach(() => {
  for (const code of ['de', 'pt', 'pt-br', 'fr', 'en', 'xx-test']) unregisterLocale(code);
});

describe('packs', () => {
  it('fr and en have the same keys', () => {
    expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
  });

  it('fr has the placeholders of en, and plural forms where en has them', () => {
    for (const key of Object.keys(en) as PcMessageKey[]) {
      const english = en[key] as PcMessage;
      const french = fr[key] as PcMessage;
      expect(typeof french, key).toBe(typeof english);
      // A plural form may leave out {count} ("Une modification"): `other` holds every placeholder.
      const frOther = typeof french === 'string' ? french : french.other;
      const enOther = typeof english === 'string' ? english : english.other;
      expect(placeholders(frOther), key).toEqual(placeholders(enOther));
      for (const name of placeholders(french)) expect(placeholders(english).has(name), `${key}: {${name}}`).toBe(true);
    }
  });

  it('no message is empty', () => {
    for (const pack of [en, fr]) {
      for (const [key, message] of Object.entries(pack)) {
        const texts: string[] = typeof message === 'string' ? [message] : Object.values(message);
        for (const text of texts) expect(text.trim(), key).not.toBe('');
      }
    }
  });
});

describe('resolveLocale', () => {
  it('takes the language, or its base language, else English', () => {
    expect(resolveLocale('fr')).toBe('fr');
    expect(resolveLocale('FR_ca')).toBe('fr');
    expect(resolveLocale('en-GB')).toBe('en');
    expect(resolveLocale('de')).toBe('en');
    expect(resolveLocale('')).toBe(resolveLocale('auto'));
  });

  it("'auto' takes the first available language of the browser", () => {
    expect(resolveLocale('auto', ['de-DE', 'fr-FR', 'en'])).toBe('fr');
    expect(resolveLocale('auto', ['ja'])).toBe('en');
    expect(resolveLocale(undefined, [])).toBe('en');
  });

  it('knows the registered languages', () => {
    expect(resolveLocale('pt-BR')).toBe('en');
    registerLocale('pt-BR', { 'editor.apply': 'Aplicar' });
    expect(resolveLocale('pt-BR')).toBe('pt-br');
    expect(resolveLocale('pt')).toBe('en');
    expect(availableLocales()).toEqual(['en', 'fr', 'pt-br']);
  });

  it('normalizes the tags', () => {
    expect(normalizeLocale(' pt_BR ')).toBe('pt-br');
  });
});

describe('translator', () => {
  it('translates, with its language', () => {
    const tr = getTranslator('fr');
    expect(tr.locale).toBe('fr');
    expect(tr.t('editor.apply')).toBe('Appliquer');
    expect(getTranslator('en').t('editor.apply')).toBe('Apply');
  });

  it('replaces the placeholders, numbers formatted for the language', () => {
    expect(getTranslator('en').t('grid.point', { x: 1234, y: 5 })).toBe('Point: 1,234, 5');
    expect(getTranslator('fr').t('grid.detection.grid', { size: 7.5, x: 3, y: '2' })).toBe('Taille 7,5 px · décalage 3 / 2');
    expect(getTranslator('en').t('error.imageReadNamed', { name: '{name}.png' })).toBe('Cannot read “{name}.png”: it is not an image.');
  });

  it('keeps a placeholder without a value', () => {
    expect(getTranslator('en').t('grid.point', { x: 1 } as never)).toBe('Point: 1, {y}');
  });

  it('chooses the plural form of the language', () => {
    const fr = getTranslator('fr');
    const en = getTranslator('en');
    expect(fr.t('palette.colorCount', { count: 0 })).toBe('0 couleur');
    expect(fr.t('palette.colorCount', { count: 1 })).toBe('1 couleur');
    expect(fr.t('palette.colorCount', { count: 2 })).toBe('2 couleurs');
    expect(en.t('palette.colorCount', { count: 0 })).toBe('0 colours');
    expect(en.t('palette.colorCount', { count: 1 })).toBe('1 colour');
    expect(en.t('palette.colorCount', { count: 1500 })).toBe('1,500 colours');
    expect(fr.t('palette.pending', { count: 1 })).toMatch(/^Une modification/);
    expect(fr.t('palette.pending', { count: 3 })).toMatch(/^3 modifications/);
  });

  it('formats numbers', () => {
    expect(getTranslator('fr').number(12.5)).toBe('12,5');
    expect(getTranslator('en').number(5, { minimumFractionDigits: 1 })).toBe('5.0');
  });

  it('gives the key of an unknown message', () => {
    expect(getTranslator('en').t('nope' as 'editor.apply')).toBe('nope');
  });

  it('splits a message around its values (rich)', () => {
    const strong = { tag: 'strong' };
    expect(getTranslator('fr').rich('palette.merging', { hex: strong })).toEqual(['Fusion de ', strong, ' : choisissez la couleur de destination.']);
    expect(getTranslator('en').rich('grid.point', { x: 1000, y: strong })).toEqual(['Point: ', '1,000', ', ', strong]);
  });

  it('is cached per language and overrides', () => {
    const overrides: PcMessages = { 'editor.apply': 'OK' };
    expect(getTranslator('fr')).toBe(getTranslator('fr-FR'));
    expect(getTranslator('fr', overrides)).toBe(getTranslator('fr', overrides));
    expect(getTranslator('fr', overrides)).not.toBe(getTranslator('fr'));
  });
});

describe('overrides and registered languages', () => {
  it('overrides some messages of a language (the messages prop)', () => {
    const tr = getTranslator('fr', { 'editor.apply': 'Valider', 'palette.colorCount': { one: 'une teinte', other: '{count} teintes' } });
    expect(tr.t('editor.apply')).toBe('Valider');
    expect(tr.t('editor.cancel')).toBe('Annuler');
    expect(tr.t('palette.colorCount', { count: 1 })).toBe('une teinte');
  });

  it('ignores invalid messages', () => {
    const tr = getTranslator('en', { 'editor.apply': 42, 'editor.cancel': { one: 'x' } } as unknown as PcMessages);
    expect(tr.t('editor.apply')).toBe('Apply');
    expect(tr.t('editor.cancel')).toBe('Cancel');
  });

  it('adds a language that falls back on English', () => {
    registerLocale('de', { 'editor.apply': 'Anwenden' });
    const tr = getTranslator('de-AT');
    expect(tr.locale).toBe('de');
    expect(tr.t('editor.apply')).toBe('Anwenden');
    expect(tr.t('editor.cancel')).toBe('Cancel');
    expect(tr.t('palette.colorCount', { count: 2 })).toBe('2 colours');
  });

  it('falls back on the base language, then English', () => {
    registerLocale('pt', { 'editor.apply': 'Aplicar', 'editor.cancel': 'Cancelar' });
    registerLocale('pt-BR', { 'editor.cancel': 'Desistir' });
    const tr = getTranslator('pt-BR');
    expect([tr.t('editor.apply'), tr.t('editor.cancel'), tr.t('editor.undo')]).toEqual(['Aplicar', 'Desistir', 'Undo']);
  });

  it('overrides a built-in language, adds to a registration, and drops it', () => {
    const before = getTranslator('fr');
    registerLocale('fr', { 'editor.apply': 'Valider' });
    registerLocale('fr', { 'editor.cancel': 'Fermer' });
    const after = getTranslator('fr');
    expect(after).not.toBe(before);
    expect([after.t('editor.apply'), after.t('editor.cancel'), after.t('editor.undo')]).toEqual(['Valider', 'Fermer', 'Défaire']);
    unregisterLocale('fr');
    expect(getTranslator('fr').t('editor.apply')).toBe('Appliquer');
  });

  it('accepts a language Intl does not know', () => {
    registerLocale('xx-test', { 'editor.apply': 'Xx' });
    const tr = getTranslator('xx-test');
    expect(tr.t('palette.colorCount', { count: 2 })).toBe('2 colours');
    expect(tr.t('editor.apply')).toBe('Xx');
  });

  it('refuses an invalid tag', () => {
    expect(() => registerLocale('auto', {})).toThrow(TypeError);
    expect(() => registerLocale(' ', {})).toThrow(TypeError);
  });

  it('notifies the listeners', () => {
    const listener = vi.fn();
    const stop = onLocalesChange(listener);
    registerLocale('de', { 'editor.apply': 'Anwenden' });
    unregisterLocale('de');
    unregisterLocale('de');
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    registerLocale('de', {});
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
