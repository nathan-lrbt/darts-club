import { useSyncExternalStore } from 'react';
import { getLocales } from 'expo-localization';
import * as SecureStore from 'expo-secure-store';
import { detectLanguage } from '@dartclub/shared/content';
import { SUPPORTED_LANGUAGES, type Language } from '@dartclub/shared/i18n';
import { i18n } from './i18n';
import { supabase } from './supabase';

/** The player's own choice, kept on the device (not secret, but already available). */
export const LANGUAGE_KEY = 'app.language';

const isLanguage = (value: unknown): value is Language =>
  (SUPPORTED_LANGUAGES as readonly unknown[]).includes(value);

/** The saved choice, otherwise the device's languages (French by default). */
export function initialLanguage(): Language {
  try {
    const saved = SecureStore.getItem(LANGUAGE_KEY);
    if (isLanguage(saved)) return saved;
  } catch {
    // Unreadable store: fall back to the device's languages.
  }
  return detectLanguage(getLocales().map((locale) => locale.languageTag));
}

/** Applies the saved or detected language; called once at startup. */
export function applyInitialLanguage(): void {
  void i18n.changeLanguage(initialLanguage());
}

/**
 * Switches the app language now, remembers it on this device and, for a signed-in
 * player, saves it on the profile so emails use it too. A failed profile update
 * does not undo the switch (it is saved again at the next change).
 */
export async function setLanguage(language: Language, userId?: string | null): Promise<void> {
  await i18n.changeLanguage(language);
  await SecureStore.setItemAsync(LANGUAGE_KEY, language);
  if (userId) {
    await supabase.from('profiles').update({ language }).eq('id', userId);
  }
}

const subscribe = (onChange: () => void) => {
  i18n.on('languageChanged', onChange);
  return () => i18n.off('languageChanged', onChange);
};

/** The current language; the calling component re-renders when it changes. */
export function useLanguage(): Language {
  return useSyncExternalStore(subscribe, () => i18n.language as Language);
}
