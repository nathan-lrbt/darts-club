import { useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { colors, radii, spacing, typography } from '@dartclub/shared/theme';
import type { ErrorMessage } from '@/lib/authErrors';
import { t } from '@/lib/i18n';

export function FormScreen({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        {hint ? <Text style={styles.hint}>{hint}</Text> : null}
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export function TextField({
  label,
  error,
  ...input
}: { label: string; error?: string } & Omit<TextInputProps, 'style' | 'accessibilityLabel'>) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.cream}
        style={[styles.input, error ? styles.inputError : null]}
        autoCorrect={false}
        // No capital first letter by default: emails, passwords and codes are typed
        // as they are. A field can still ask for capitals.
        autoCapitalize="none"
        {...input}
      />
      {error ? <Text style={styles.error}>{t(error)}</Text> : null}
    </View>
  );
}

export function CheckboxRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <View style={styles.checkRow}>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        trackColor={{ true: colors.gold }}
      />
      <Text style={styles.checkLabel}>{label}</Text>
    </View>
  );
}

export function PrimaryButton({
  label,
  onPress,
  busy = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy, disabled: disabled || busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={[styles.button, disabled || busy ? styles.buttonDisabled : null]}
    >
      {busy ? (
        <ActivityIndicator color={colors.black} />
      ) : (
        <Text style={styles.buttonText}>{label}</Text>
      )}
    </Pressable>
  );
}

export function TextLink({
  label,
  onPress,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable accessibilityRole="link" onPress={onPress} disabled={disabled} style={styles.link}>
      <Text style={[styles.linkText, disabled ? styles.linkDisabled : null]}>{label}</Text>
    </Pressable>
  );
}

export function FormMessage({
  message,
  tone = 'error',
}: {
  message: ErrorMessage | null;
  tone?: 'error' | 'info';
}) {
  if (!message) return null;
  return (
    <Text
      style={tone === 'error' ? styles.formError : styles.formInfo}
      accessibilityLiveRegion="polite"
    >
      {t(message.key, message.params)}
    </Text>
  );
}

/** Seconds left before a code can be sent again; start() restarts the countdown. */
export function useCooldown(seconds = 60): { left: number; start: () => void } {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);
  return { left, start: () => setLeft(seconds) };
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.ink },
  screen: { flexGrow: 1, justifyContent: 'center', padding: spacing.lg, gap: spacing.md },
  title: {
    color: colors.gold,
    fontSize: typography.size.xl,
    fontFamily: typography.family.heading,
  },
  hint: { color: colors.cream, fontSize: typography.size.md },
  field: { gap: spacing.xs },
  label: { color: colors.cream, fontSize: typography.size.sm },
  input: {
    backgroundColor: colors.white,
    color: colors.black,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: typography.size.md,
  },
  inputError: { borderWidth: 2, borderColor: colors.danger },
  error: { color: colors.danger, fontSize: typography.size.sm },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  checkLabel: { color: colors.cream, flex: 1 },
  button: {
    backgroundColor: colors.gold,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: colors.black, fontWeight: '600', fontSize: typography.size.md },
  link: { paddingVertical: spacing.sm, alignItems: 'center' },
  linkText: { color: colors.goldLight, fontSize: typography.size.sm },
  linkDisabled: { opacity: 0.5 },
  formError: { color: colors.danger, fontSize: typography.size.sm },
  formInfo: { color: colors.cream, fontSize: typography.size.sm },
});
