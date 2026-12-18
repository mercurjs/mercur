import i18n from "i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import { initReactI18next } from "react-i18next";

import {
  defaultI18nOptions,
  PERSISTED_LANGUAGE_CACHES,
} from "../../../i18n/config";
import translations from "../../../i18n/translations";
import customI18nResources from "virtual:mercur/i18n";
import config from "virtual:mercur/config";

function deepMerge(
  target: Record<string, any>,
  source: Record<string, any>,
): Record<string, any> {
  const result = { ...target };

  for (const key of Object.keys(source)) {
    if (
      source[key] &&
      typeof source[key] === "object" &&
      !Array.isArray(source[key]) &&
      target[key] &&
      typeof target[key] === "object" &&
      !Array.isArray(target[key])
    ) {
      result[key] = deepMerge(target[key], source[key]);
    } else {
      result[key] = source[key];
    }
  }

  return result;
}

const mergedTranslations = deepMerge(translations, customI18nResources);

export const I18n = () => {
  if (i18n.isInitialized) {
    return null;
  }

  const detector = new LanguageDetector(null, {
    lookupCookie: "lng",
    lookupLocalStorage: "lng",
  });
  const defaultLanguage = config.i18n?.defaultLanguage;

  i18n
    .use(detector)
    .use(initReactI18next)
    .init(
      {
        ...defaultI18nOptions,
        // The configured language outranks the browser's, but never a
        // language the user picked: passed as `lng` it would override both.
        ...(defaultLanguage && {
          detection: {
            ...defaultI18nOptions.detection,
            order: ["cookie", "localStorage"],
          },
          fallbackLng: [...new Set([defaultLanguage, "en"])],
        }),
        resources: mergedTranslations,
        supportedLngs: Object.keys(mergedTranslations),
      },
      () => {
        i18n.on("languageChanged", (language) => {
          detector.cacheUserLanguage(language, PERSISTED_LANGUAGE_CACHES);
        });
      },
    );

  return null;
};

export { i18n };
