// The translation of the UI of PixelClean: see "Languages" in docs/integration.md.
export {
  BUILTIN_MESSAGES,
  FALLBACK_LOCALE,
  availableLocales,
  browserLanguages,
  getTranslator,
  normalizeLocale,
  onLocalesChange,
  registerLocale,
  resolveLocale,
  unregisterLocale,
} from './i18n';
export { en as enMessages } from './messages/en';
export { fr as frMessages } from './messages/fr';
export type { Messages, PcLocale, PcMessage, PcMessageArgs, PcMessageKey, PcMessageParams, PcMessages, PcPluralMessage, PcTranslator } from './types';
