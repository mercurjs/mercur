import { InitOptions } from "i18next"

import translations from "./translations"

export const defaultI18nOptions: InitOptions = {
  debug: process.env.NODE_ENV === "development",
  detection: {
    // Nothing is cached on detection: only a language the user picks is
    // stored (see PERSISTED_LANGUAGE_CACHES), so a detected or fallback
    // language never masquerades as a choice.
    caches: [],
    lookupCookie: "lng",
    lookupLocalStorage: "lng",
    order: ["cookie", "localStorage", "navigator"],
  },
  fallbackLng: "en",
  interpolation: {
    escapeValue: false,
  },
  resources: translations,
  supportedLngs: Object.keys(translations),
}

export const PERSISTED_LANGUAGE_CACHES = ["cookie", "localStorage"]
