import { Fragment, useState, type ReactElement, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '@dartclub/shared/theme';
import { SUPPORTED_LANGUAGES, type Language } from '@dartclub/shared/i18n';
import { t } from '@/lib/i18n';
import { setLanguage, useLanguage } from '@/lib/language';

/** Each language is named in itself, so it can be found whatever the current one. */
const NAMES: Record<Language, string> = { fr: 'Français', en: 'English' };

/** Français / English choice, applied at once. */
export function LanguageSwitch({ userId }: { userId?: string | null }) {
  const current = useLanguage();
  const [busy, setBusy] = useState(false);
  const choose = async (language: Language) => {
    if (language === current || busy) return;
    setBusy(true);
    try {
      await setLanguage(language, userId);
    } finally {
      setBusy(false);
    }
  };
  return (
    <View
      style={styles.row}
      accessibilityRole="radiogroup"
      accessibilityLabel={t('language.label')}
    >
      {SUPPORTED_LANGUAGES.map((language) => {
        const selected = language === current;
        return (
          <Pressable
            key={language}
            accessibilityRole="radio"
            accessibilityState={{ selected, disabled: busy }}
            accessibilityLanguage={language}
            onPress={() => void choose(language)}
            style={[styles.option, selected && styles.selected]}
          >
            <Text style={[styles.text, selected && styles.selectedText]}>{NAMES[language]}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Remounts a screen when the language changes, so every text is read again. The
 * navigation state is kept (this wraps each screen, not the navigator).
 */
export function LanguageScope({ children }: { children: ReactNode }) {
  const language = useLanguage();
  return <Fragment key={language}>{children}</Fragment>;
}

/** `screenLayout` for navigators whose screens are leaves. */
export const languageScreenLayout = ({ children }: { children: ReactNode }): ReactElement => (
  <LanguageScope>{children}</LanguageScope>
);

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'center', gap: spacing.sm },
  option: {
    borderWidth: 1,
    borderColor: colors.gold,
    borderRadius: radii.md,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  selected: { backgroundColor: colors.gold },
  text: { color: colors.gold, fontSize: typography.size.sm },
  selectedText: { color: colors.black, fontWeight: '600' },
});
