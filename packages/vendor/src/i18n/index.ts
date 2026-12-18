import en from "./translations/en.json"
import translations from "./translations"

export type I18nMessages = typeof en

/**
 * The panel's built-in texts by language code (`{ en: {...}, pl: {...} }`),
 * the base that a plugin's `i18n/index.ts` is merged over.
 */
export const messages: Record<string, Record<string, unknown>> =
  Object.fromEntries(
    Object.entries(translations).map(([language, { translation }]) => [
      language,
      translation,
    ])
  )

export const languages = Object.keys(messages)
