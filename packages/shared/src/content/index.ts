/**
 * Admin-editable translatable text is stored as `{ fr, en? }` (French required).
 */
import type { AppLanguage } from '../time';

export type LocalizedText = { fr: string; en?: string | null };

/** Pick the text in `lang`, falling back to French when missing or blank. */
export function localize(text: LocalizedText | null | undefined, lang: AppLanguage): string {
  if (!text) return '';
  const value = lang === 'en' ? text.en : text.fr;
  return value && value.trim() !== '' ? value : text.fr;
}

/** True when `value` is a valid LocalizedText (non-empty French, optional string English). */
export function isLocalizedText(value: unknown): value is LocalizedText {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  const keysOk = Object.keys(v).every((k) => k === 'fr' || k === 'en');
  const frOk = typeof v.fr === 'string' && v.fr.trim() !== '';
  const enOk = v.en === undefined || v.en === null || typeof v.en === 'string';
  return keysOk && frOk && enOk;
}

/**
 * App language from the device's preferred locales (most preferred first):
 * English when the device's first French-or-English locale is English, otherwise French.
 */
export function detectLanguage(deviceLocales: readonly string[]): AppLanguage {
  for (const tag of deviceLocales) {
    const base = tag.toLowerCase().split(/[-_]/)[0];
    if (base === 'en') return 'en';
    if (base === 'fr') return 'fr';
  }
  return 'fr';
}
