import i18next from 'i18next';
import { DEFAULT_LANGUAGE, resources, SUPPORTED_LANGUAGES } from '@dartclub/shared/i18n';

/** App-wide i18next instance, initialised synchronously with the bundled catalogs. */
export const i18n = i18next.createInstance();
void i18n.init({
  lng: DEFAULT_LANGUAGE,
  fallbackLng: DEFAULT_LANGUAGE,
  supportedLngs: [...SUPPORTED_LANGUAGES],
  resources,
  initAsync: false,
  interpolation: { escapeValue: false },
});

export const t = (key: string, options?: Record<string, unknown>): string =>
  i18n.t(key, options ?? {});
