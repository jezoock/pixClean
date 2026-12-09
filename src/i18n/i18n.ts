/**
 * The translation of the UI: the built-in packs (`en`, `fr`), the packs a host registers, and the translators the
 * components render with. No dependency: `Intl.PluralRules` chooses the plural forms, `Intl.NumberFormat` formats numbers.
 *
 * The registry is shared by every copy of this module in the page (the lazy loader and the custom elements of the
 * package are two builds): it lives on `globalThis`, under a `Symbol.for` key.
 */
import { en } from './messages/en';
import { fr } from './messages/fr';
import type { Messages, PcLocale, PcMessage, PcMessageArgs, PcMessageKey, PcMessages, PcPluralMessage, PcTranslator } from './types';

/** The packs shipped with the editor. English is the fallback of every message and of every unknown language. */
export const BUILTIN_MESSAGES: Readonly<Record<'en' | 'fr', Messages>> = Object.freeze({ en, fr });

/** The language of the fallback. */
export const FALLBACK_LOCALE = 'en';

interface Registry {
  /** The packs registered by the host, by normalized language tag. */
  packs: Map<string, PcMessages>;
  /** Bumped by every registration: the cached translators of an older version are stale. */
  version: number;
  listeners: Set<() => void>;
}

const REGISTRY_KEY = Symbol.for('pixelclean.i18n');

function registry(): Registry {
  const scope = globalThis as typeof globalThis & { [REGISTRY_KEY]?: Registry };
  return (scope[REGISTRY_KEY] ??= { packs: new Map(), version: 0, listeners: new Set() });
}

/** `en_GB` / `EN-gb` → `en-gb`: the tags are compared without case, `_` read as `-`. */
export const normalizeLocale = (tag: string): string => tag.trim().replace(/_/g, '-').toLowerCase();

const isPlural = (message: unknown): message is PcPluralMessage => typeof message === 'object' && message !== null && typeof (message as { other?: unknown }).other === 'string';

/** Keeps the valid messages of a pack given by a host (a string, or plural forms with `other`). */
function cleanPack(messages: PcMessages): PcMessages {
  const out: Record<string, PcMessage> = {};
  for (const [key, message] of Object.entries(messages ?? {})) {
    if (typeof message === 'string' || isPlural(message)) out[key] = message;
  }
  return out as PcMessages;
}

function notify() {
  for (const listener of [...registry().listeners]) listener();
}

/**
 * Registers the messages of a language (`'de'`, `'pt-BR'`…), or overrides some of a built-in one (`'fr'`). Calling it again
 * for the same language adds to its messages. The missing messages fall back on the base language (`pt` for `pt-BR`),
 * then on English. The editors on the page render again.
 */
export function registerLocale(locale: string, messages: PcMessages): void {
  const code = normalizeLocale(locale);
  if (!code || code === 'auto') throw new TypeError(`PixelClean: invalid language tag "${locale}".`);
  const { packs } = registry();
  packs.set(code, { ...packs.get(code), ...cleanPack(messages) });
  registry().version++;
  notify();
}

/** Removes the messages registered for a language (a built-in language keeps its own). */
export function unregisterLocale(locale: string): void {
  if (!registry().packs.delete(normalizeLocale(locale))) return;
  registry().version++;
  notify();
}

/** The languages the editor can show: the built-in ones and the registered ones (normalized tags). */
export function availableLocales(): string[] {
  return [...new Set([...Object.keys(BUILTIN_MESSAGES), ...registry().packs.keys()])].sort();
}

/** The languages of the browser, most preferred first (none outside a browser). */
export function browserLanguages(): readonly string[] {
  const nav = (globalThis as { navigator?: { languages?: readonly string[]; language?: string } }).navigator;
  if (!nav) return [];
  if (nav.languages?.length) return nav.languages;
  return nav.language ? [nav.language] : [];
}

/** The available language for a tag: itself, else its base language (`fr` for `fr-CA`), else none. */
function match(tag: string, available: readonly string[]): string | undefined {
  const code = normalizeLocale(tag);
  if (available.includes(code)) return code;
  const base = code.split('-')[0];
  return available.includes(base) ? base : undefined;
}

/**
 * The language the editor shows for `locale`: the language itself when it is available, else its base language, else
 * English. `'auto'` (or nothing) takes the first available of `preferred`, the languages of the browser by default.
 */
export function resolveLocale(locale?: PcLocale | null, preferred: readonly string[] = browserLanguages()): string {
  const available = availableLocales();
  const wanted = !locale || normalizeLocale(locale) === 'auto' ? preferred : [locale];
  for (const tag of wanted) {
    const found = match(tag, available);
    if (found) return found;
  }
  return FALLBACK_LOCALE;
}

// ---------------------------------------------------------------------------------------------------------------------
// Translators

/** A valid tag for `Intl`, else English (a registered tag may be one `Intl` refuses). */
function intlLocale(code: string): string {
  try {
    return Intl.getCanonicalLocales(code)[0] ?? FALLBACK_LOCALE;
  } catch {
    return FALLBACK_LOCALE;
  }
}

const TEMPLATE = /\{(\w+)\}/g;

/** The pack of `code` with its fallbacks: English, the base language, the language, then the overrides. */
function mergedPack(code: string, overrides?: PcMessages): Record<string, PcMessage> {
  const { packs } = registry();
  const base = code.split('-')[0];
  const builtin = BUILTIN_MESSAGES as Readonly<Record<string, PcMessages>>;
  const chain = [builtin[FALLBACK_LOCALE], packs.get(FALLBACK_LOCALE)];
  if (base !== FALLBACK_LOCALE) chain.push(builtin[base], packs.get(base));
  if (code !== base) chain.push(builtin[code], packs.get(code));
  chain.push(overrides);
  return Object.assign({}, ...chain.filter(Boolean)) as Record<string, PcMessage>;
}

function createTranslator(code: string, overrides?: PcMessages): PcTranslator {
  const pack = mergedPack(code, overrides);
  const intl = intlLocale(code);
  const plurals = new Intl.PluralRules(intl);
  const numberFormats = new Map<string, Intl.NumberFormat>();
  const number = (value: number, options: Intl.NumberFormatOptions = { maximumFractionDigits: 2 }): string => {
    const id = JSON.stringify(options);
    let format = numberFormats.get(id);
    if (!format) numberFormats.set(id, (format = new Intl.NumberFormat(intl, options)));
    return format.format(value);
  };
  const template = (key: string, params: Readonly<Record<string, unknown>>): string => {
    const message = pack[key];
    if (message === undefined) return key;
    if (typeof message === 'string') return message;
    const count = Number(params.count);
    return (Number.isFinite(count) ? message[plurals.select(count)] : undefined) ?? message.other;
  };
  const value = (raw: unknown): unknown => (typeof raw === 'number' ? number(raw) : raw);
  const rich = <V>(key: string, params: Readonly<Record<string, string | number | V>>): (string | V)[] => {
    const parts: (string | V)[] = [];
    let last = 0;
    const text = template(key, params);
    for (const found of text.matchAll(TEMPLATE)) {
      const index = found.index ?? 0;
      if (!(found[1] in params)) continue;
      if (index > last) parts.push(text.slice(last, index));
      parts.push(value(params[found[1]]) as string | V);
      last = index + found[0].length;
    }
    if (last < text.length) parts.push(text.slice(last));
    return parts;
  };
  return Object.freeze({
    locale: code,
    number,
    rich: rich as PcTranslator['rich'],
    t: <K extends PcMessageKey>(key: K, ...args: PcMessageArgs<K>): string => {
      const params = (args[0] ?? {}) as Readonly<Record<string, string | number>>;
      return template(key, params).replace(TEMPLATE, (whole, name: string) => (name in params ? String(value(params[name])) : whole));
    },
  });
}

/** Translators by language, for the current version of the registry. */
let cache = new Map<string, PcTranslator>();
let overrideCache = new WeakMap<PcMessages, Map<string, PcTranslator>>();
let cacheVersion = -1;

/**
 * The translator of `locale` (see `resolveLocale()`), with `overrides` over its messages (the `messages` prop). Cached: the
 * same language and overrides give the same translator until a pack is registered.
 */
export function getTranslator(locale?: PcLocale | null, overrides?: PcMessages | null): PcTranslator {
  const { version } = registry();
  if (version !== cacheVersion) {
    cache = new Map();
    overrideCache = new WeakMap();
    cacheVersion = version;
  }
  const code = resolveLocale(locale);
  let byCode = cache;
  if (overrides) {
    byCode = overrideCache.get(overrides) ?? new Map();
    overrideCache.set(overrides, byCode);
  }
  let translator = byCode.get(code);
  if (!translator) byCode.set(code, (translator = createTranslator(code, overrides ? cleanPack(overrides) : undefined)));
  return translator;
}

/**
 * Calls `listener` when the messages may have changed: a pack is registered or removed, or the languages of the browser
 * changed (`languagechange`, for `'auto'`). Returns the function that stops it. The components re-render with it.
 */
export function onLocalesChange(listener: () => void): () => void {
  const { listeners } = registry();
  const target = globalThis as { addEventListener?: typeof addEventListener; removeEventListener?: typeof removeEventListener };
  listeners.add(listener);
  target.addEventListener?.('languagechange', listener);
  return () => {
    listeners.delete(listener);
    target.removeEventListener?.('languagechange', listener);
  };
}
