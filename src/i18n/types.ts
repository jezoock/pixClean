import type { en } from './messages/en';

/** A message with a count: one template per plural category of `Intl.PluralRules`; `other` is the fallback of the others. */
export type PcPluralMessage = { readonly other: string } & { readonly [Category in Intl.LDMLPluralRule]?: string };

/** A message: a template with `{name}` placeholders, or the templates of the plural categories (with `{count}`). */
export type PcMessage = string | PcPluralMessage;

type EnglishPack = typeof en;

/** The keys of the catalog (those of the English pack). */
export type PcMessageKey = keyof EnglishPack;

/** A complete pack: every key, a plain message where English has one, a plural one where English has one. */
export type Messages = { readonly [K in PcMessageKey]: EnglishPack[K] extends string ? string : PcPluralMessage };

/** Messages a host gives (`registerLocale()`, the `messages` prop): any subset of the keys; the missing ones fall back. */
export type PcMessages = { readonly [K in PcMessageKey]?: PcMessage };

/** `'auto'` (the languages of the browser, `navigator.languages`), or a language tag: `'fr'`, `'en'`, `'en-GB'`, a registered one. */
export type PcLocale = 'auto' | 'fr' | 'en' | (string & {});

/** The `{names}` in a template. */
type Placeholders<S> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

/** The placeholders of a message: those of its templates, and `count` for a plural message. */
type PlaceholdersOf<M> = M extends string ? Placeholders<M> : M extends Readonly<Record<string, string>> ? Placeholders<M[keyof M]> | 'count' : never;

/** The values of the placeholders of `K`. Numbers are formatted for the language (`1 234,5` in French). */
export type PcMessageParams<K extends PcMessageKey> = { readonly [Name in PlaceholdersOf<EnglishPack[K]>]: string | number };

/** The arguments of `t(key, …)` after the key: the params when the message has placeholders, else none. */
export type PcMessageArgs<K extends PcMessageKey> = [PlaceholdersOf<EnglishPack[K]>] extends [never] ? [] : [params: PcMessageParams<K>];

/** The messages of one language, resolved with their fallbacks, and the formats of that language. */
export interface PcTranslator {
  /** The language tag the messages are in (`'fr'`, `'en'`, a registered one): the `lang` of the editor. */
  readonly locale: string;
  /** The message of `key` with its placeholders replaced; the plural form is chosen by `count`. An unknown key gives itself. */
  t<K extends PcMessageKey>(key: K, ...args: PcMessageArgs<K>): string;
  /**
   * Same as `t()`, as a list of text and values, for a message that puts markup around a value: `rich('palette.merging',
   * { hex: <strong>#FF0000</strong> })` gives `['Merging ', <strong>…</strong>, ': choose…']`.
   */
  rich<K extends PcMessageKey, V>(key: K, params: { readonly [Name in keyof PcMessageParams<K>]: string | number | V }): (string | V)[];
  /** A number in the format of the language (`Intl.NumberFormat`). */
  number(value: number, options?: Intl.NumberFormatOptions): string;
}
