import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { colors, spacing, typography } from '@dartclub/shared/theme';
import { FormMessage, PrimaryButton, TextField, TextLink, useCooldown } from '@/components/form';
import {
  finishReauthentication,
  requestReauthCode,
  signOut,
  startReauthentication,
  type SecondFactor,
} from '@/lib/auth';
import {
  confirmAuthenticatorEnrollment,
  removeAuthenticator,
  startAuthenticatorEnrollment,
  verifiedAuthenticator,
  verifyWithAuthenticator,
  type Enrollment,
} from '@/lib/authenticator';
import { authErrorMessage, type ErrorMessage } from '@/lib/authErrors';
import { t } from '@/lib/i18n';
import { validateCode } from '@/lib/validation';

const codeFieldProps = {
  keyboardType: 'number-pad',
  autoComplete: 'one-time-code',
  textContentType: 'oneTimeCode',
  maxLength: 6,
} as const;

// ---------------------------------------------------------------------------------------
// Sign-in: the authenticator code replaces the emailed new-device code
// ---------------------------------------------------------------------------------------

export interface VerifyAuthenticatorDeps {
  verify(code: string): Promise<void>;
  signOut(): Promise<void>;
}

const defaultVerifyDeps: VerifyAuthenticatorDeps = { verify: verifyWithAuthenticator, signOut };

/**
 * Second sign-in step for accounts with an authenticator app, at every new sign-in. There
 * is no email fallback: a player who lost the app asks the club to reset it.
 */
export function VerifyAuthenticatorForm({
  refresh,
  deps = defaultVerifyDeps,
}: {
  refresh: () => Promise<void>;
  deps?: VerifyAuthenticatorDeps;
}) {
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | undefined>();
  const [message, setMessage] = useState<ErrorMessage | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const invalid = validateCode(code);
    setCodeError(invalid);
    if (invalid) return;
    setBusy(true);
    setMessage(null);
    try {
      await deps.verify(code);
      await refresh();
    } catch (error) {
      setCode('');
      setMessage(authErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <TextField
        label={t('auth.fields.code')}
        value={code}
        onChangeText={setCode}
        error={codeError}
        {...codeFieldProps}
      />
      <FormMessage message={message} />
      <PrimaryButton label={t('auth.actions.confirm')} onPress={() => void submit()} busy={busy} />
      <FormMessage message={{ key: 'authenticator.lost' }} tone="info" />
      <TextLink label={t('auth.actions.otherAccount')} onPress={() => void deps.signOut()} />
    </>
  );
}

// ---------------------------------------------------------------------------------------
// Account settings: turn the authenticator on or off, after re-authenticating
// ---------------------------------------------------------------------------------------

export interface AuthenticatorSettingsDeps {
  current(): Promise<string | null>;
  start(email: string, password: string): Promise<SecondFactor>;
  resend(): Promise<void>;
  finish(userId: string, code: string, factor: SecondFactor): Promise<void>;
  enroll(): Promise<Enrollment>;
  confirm(factorId: string, code: string): Promise<void>;
  remove(factorId: string): Promise<void>;
  openLink(uri: string): Promise<unknown>;
}

export const defaultAuthenticatorDeps: AuthenticatorSettingsDeps = {
  current: verifiedAuthenticator,
  start: startReauthentication,
  resend: requestReauthCode,
  finish: finishReauthentication,
  enroll: startAuthenticatorEnrollment,
  confirm: confirmAuthenticatorEnrollment,
  remove: removeAuthenticator,
  openLink: (uri) => Linking.openURL(uri),
};

/** `factorId` is the authenticator being removed, or null while adding one. */
type Step =
  | { name: 'loading' }
  | { name: 'loadError' }
  | { name: 'overview'; factorId: string | null }
  | { name: 'password'; factorId: string | null }
  | { name: 'code'; factorId: string | null; factor: SecondFactor }
  | { name: 'setup'; enrollment: Enrollment }
  | { name: 'done'; enabled: boolean };

const groupedKey = (secret: string) => secret.replace(/(.{4})(?=.)/g, '$1 ');

/**
 * Adding or removing the authenticator requires a re-authentication first (password plus
 * the current second factor; account-security "Re-authentication for sensitive actions").
 * Signing in again replaces the session mid-flow, so the session redirects are held until
 * the flow ends; the new session is then checked again.
 */
export function AuthenticatorSettings({
  userId,
  email,
  holdRedirects,
  refresh,
  deps = defaultAuthenticatorDeps,
}: {
  userId: string;
  email: string | null;
  holdRedirects: () => () => void;
  refresh: () => Promise<void>;
  deps?: AuthenticatorSettingsDeps;
}) {
  const [step, setStep] = useState<Step>({ name: 'loading' });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [message, setMessage] = useState<{ text: ErrorMessage; tone: 'error' | 'info' } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const cooldown = useCooldown();
  const release = useRef<(() => void) | null>(null);

  const load = useCallback(async () => {
    setStep({ name: 'loading' });
    try {
      setStep({ name: 'overview', factorId: await deps.current() });
    } catch {
      setStep({ name: 'loadError' });
    }
  }, [deps]);
  useEffect(() => {
    void load();
  }, [load]);

  /** Ends the hold and checks the (new) session; safe to call more than once. */
  const settle = useCallback(async () => {
    if (!release.current) return;
    release.current();
    release.current = null;
    await refresh();
  }, [refresh]);
  useEffect(
    () => () => {
      void settle();
    },
    [settle],
  );

  const fail = (error: unknown) => setMessage({ text: authErrorMessage(error), tone: 'error' });

  const reauthenticate = async (factorId: string | null) => {
    if (!password) {
      setFieldError('auth.errors.required');
      return;
    }
    setFieldError(undefined);
    setMessage(null);
    if (!email) return;
    setBusy(true);
    const releaseHold = holdRedirects();
    try {
      const factor = await deps.start(email, password);
      release.current = releaseHold;
      setPassword('');
      if (factor === 'email') cooldown.start();
      setStep({ name: 'code', factorId, factor });
    } catch (error) {
      // The session may already be the new one: check whichever session is current.
      release.current = releaseHold;
      await settle();
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  const checkCode = (): boolean => {
    const invalid = validateCode(code);
    setFieldError(invalid);
    setMessage(null);
    return !invalid;
  };

  const confirmReauth = async (factorId: string | null, factor: SecondFactor) => {
    if (!checkCode()) return;
    setBusy(true);
    try {
      await deps.finish(userId, code, factor);
      setCode('');
      if (factorId) {
        await deps.remove(factorId);
        setStep({ name: 'done', enabled: false });
        await settle();
      } else {
        setStep({ name: 'setup', enrollment: await deps.enroll() });
      }
    } catch (error) {
      setCode('');
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  const confirmSetup = async (enrollment: Enrollment) => {
    if (!checkCode()) return;
    setBusy(true);
    try {
      await deps.confirm(enrollment.factorId, code);
      setStep({ name: 'done', enabled: true });
      await settle();
    } catch (error) {
      setCode('');
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    cooldown.start();
    try {
      await deps.resend();
      setMessage({ text: { key: 'auth.hints.codeSent' }, tone: 'info' });
    } catch (error) {
      fail(error);
    }
  };

  const feedback = <FormMessage message={message?.text ?? null} tone={message?.tone} />;
  const codeField = (
    <TextField
      label={t('auth.fields.code')}
      value={code}
      onChangeText={setCode}
      error={fieldError}
      {...codeFieldProps}
    />
  );

  switch (step.name) {
    case 'loading':
      return <ActivityIndicator color={colors.gold} accessibilityLabel={t('common.loading')} />;

    case 'loadError':
      return (
        <>
          <FormMessage message={{ key: 'authenticator.loadError' }} />
          <PrimaryButton label={t('auth.actions.retry')} onPress={() => void load()} />
        </>
      );

    case 'overview':
      return (
        <>
          <FormMessage
            message={{ key: step.factorId ? 'authenticator.statusOn' : 'authenticator.statusOff' }}
            tone="info"
          />
          <PrimaryButton
            label={t(step.factorId ? 'authenticator.remove' : 'authenticator.add')}
            onPress={() => setStep({ name: 'password', factorId: step.factorId })}
          />
        </>
      );

    case 'password':
      return (
        <>
          <FormMessage message={{ key: 'authenticator.reauth' }} tone="info" />
          <TextField
            label={t('profile.fields.currentPassword')}
            value={password}
            onChangeText={setPassword}
            error={fieldError}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
          />
          {feedback}
          <PrimaryButton
            label={t('profile.continue')}
            onPress={() => void reauthenticate(step.factorId)}
            busy={busy}
          />
        </>
      );

    case 'code':
      return (
        <>
          <FormMessage
            message={
              step.factor === 'authenticator'
                ? { key: 'authenticator.reauthAuthenticator' }
                : { key: 'profile.hints.reauthCode', params: { email } }
            }
            tone="info"
          />
          {codeField}
          {feedback}
          <PrimaryButton
            label={t('auth.actions.confirm')}
            onPress={() => void confirmReauth(step.factorId, step.factor)}
            busy={busy}
          />
          {step.factor === 'email' && (
            <TextLink
              label={
                cooldown.left > 0
                  ? t('auth.actions.resendIn', { seconds: cooldown.left })
                  : t('auth.actions.resend')
              }
              onPress={() => void resend()}
              disabled={cooldown.left > 0}
            />
          )}
        </>
      );

    case 'setup':
      return (
        <>
          <FormMessage message={{ key: 'authenticator.setupHint' }} tone="info" />
          <View style={styles.qr} testID="authenticator-qr">
            <QRCode
              value={step.enrollment.uri}
              size={200}
              backgroundColor={colors.white}
              color={colors.black}
            />
          </View>
          <TextLink
            label={t('authenticator.openApp')}
            onPress={() => void deps.openLink(step.enrollment.uri).catch(() => undefined)}
          />
          <Text style={styles.secret} selectable>
            {t('authenticator.secret', { secret: groupedKey(step.enrollment.secret) })}
          </Text>
          <FormMessage message={{ key: 'authenticator.setupCode' }} tone="info" />
          {codeField}
          {feedback}
          <PrimaryButton
            label={t('auth.actions.confirm')}
            onPress={() => void confirmSetup(step.enrollment)}
            busy={busy}
          />
        </>
      );

    case 'done':
      return (
        <FormMessage
          message={{ key: step.enabled ? 'authenticator.enabled' : 'authenticator.removed' }}
          tone="info"
        />
      );
  }
}

const styles = StyleSheet.create({
  qr: {
    alignSelf: 'center',
    padding: spacing.md,
    backgroundColor: colors.white,
    borderRadius: spacing.sm,
  },
  secret: {
    color: colors.cream,
    fontSize: typography.size.md,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
});
