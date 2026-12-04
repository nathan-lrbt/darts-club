import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '@dartclub/shared/theme';
import { FormMessage, PrimaryButton, TextField, TextLink } from '@/components/form';
import type { ErrorMessage } from '@/lib/authErrors';
import { t } from '@/lib/i18n';
import { profileErrorMessage, type Profile, type ProfileApi } from '@/lib/profile';
import { formatDay } from '@/lib/rewards';
import { hasErrors, validateProfile, type FieldErrors, type ProfileValues } from '@/lib/validation';

type LoadApi = Pick<ProfileApi, 'load' | 'avatarUrl'>;

/** The player's profile and a signed link to their avatar; reloaded when refreshKey changes. */
function useProfile(api: LoadApi, userId: string, refreshKey: number) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const loaded = await api.load(userId);
        const url = await api.avatarUrl(loaded.avatarPath);
        if (!live) return;
        setProfile(loaded);
        setAvatarUrl(url);
        setFailed(false);
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [api, userId, refreshKey]);
  return { profile, avatarUrl, failed, setProfile, setAvatarUrl };
}

/** The picture, or the initials when there is none. */
export function Avatar({
  url,
  initials,
  size = 88,
}: {
  url: string | null;
  initials: string;
  size?: number;
}) {
  const shape = { width: size, height: size, borderRadius: size / 2 };
  if (url) {
    return (
      <Image
        source={{ uri: url }}
        style={[styles.avatar, shape]}
        accessibilityLabel={t('profile.avatar')}
        accessibilityIgnoresInvertColors
      />
    );
  }
  return (
    <View
      style={[styles.avatar, styles.initials, shape]}
      accessibilityLabel={t('profile.noAvatar')}
    >
      <Text style={[styles.initialsText, { fontSize: size / 3 }]}>{initials}</Text>
    </View>
  );
}

const initialsOf = (p: Pick<Profile, 'firstName' | 'lastName'>) =>
  `${p.firstName.trim().charAt(0)}${p.lastName.trim().charAt(0)}`.toUpperCase();

/** Account tab header: avatar, name and nickname, with links to edit them and the email. */
export function ProfileSummary({
  api,
  userId,
  email,
  refreshKey,
  onEdit,
  onChangeEmail,
}: {
  api: LoadApi;
  userId: string;
  email: string | null;
  refreshKey: number;
  onEdit: () => void;
  onChangeEmail: () => void;
}) {
  const { profile, avatarUrl, failed } = useProfile(api, userId, refreshKey);
  return (
    <View style={styles.summary}>
      {profile ? (
        <>
          <Avatar url={avatarUrl} initials={initialsOf(profile)} />
          <Text style={styles.name}>
            {profile.firstName} {profile.lastName}
          </Text>
          <Text style={styles.muted}>
            {profile.nickname
              ? t('profile.nicknameShown', { nickname: profile.nickname })
              : t('profile.noNickname')}
          </Text>
        </>
      ) : failed ? (
        <Text style={styles.error}>{t('profile.loadError')}</Text>
      ) : null}
      <Text style={styles.muted}>{email}</Text>
      <View style={styles.links}>
        <TextLink label={t('profile.edit')} onPress={onEdit} />
        <TextLink label={t('profile.changeEmail')} onPress={onChangeEmail} />
      </View>
    </View>
  );
}

const valuesOf = (p: Profile): ProfileValues => ({
  firstName: p.firstName,
  lastName: p.lastName,
  nickname: p.nickname ?? '',
  phone: p.phone ?? '',
});

/** Edit screen: avatar (saved at once), then names, nickname and phone (saved together). */
export function ProfileEditor({
  api,
  userId,
  onSaved,
}: {
  api: ProfileApi;
  userId: string;
  onSaved: () => void;
}) {
  const { profile, avatarUrl, failed, setProfile, setAvatarUrl } = useProfile(api, userId, 0);
  const [values, setValues] = useState<ProfileValues | null>(null);
  const [errors, setErrors] = useState<FieldErrors<ProfileValues>>({});
  const [message, setMessage] = useState<{ text: ErrorMessage; tone: 'error' | 'info' } | null>(
    null,
  );
  const [busy, setBusy] = useState<'save' | 'avatar' | null>(null);

  useEffect(() => {
    if (profile && !values) setValues(valuesOf(profile));
  }, [profile, values]);

  if (!profile || !values) {
    return failed ? <Text style={styles.error}>{t('profile.loadError')}</Text> : null;
  }

  const set = (key: keyof ProfileValues) => (text: string) => setValues({ ...values, [key]: text });

  const changeAvatar = async (pick: boolean) => {
    setMessage(null);
    try {
      let path: string | null = null;
      if (pick) {
        const uri = await api.pickImage();
        if (!uri) return;
        setBusy('avatar');
        path = await api.uploadAvatar(userId, uri, profile.avatarPath);
      } else {
        setBusy('avatar');
        await api.removeAvatar(userId, profile.avatarPath);
      }
      setProfile({ ...profile, avatarPath: path });
      setAvatarUrl(await api.avatarUrl(path));
      setMessage({ text: { key: 'profile.avatarSaved' }, tone: 'info' });
    } catch {
      setMessage({ text: { key: 'profile.errors.avatarFailed' }, tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    const found = validateProfile(values);
    setErrors(found);
    setMessage(null);
    if (hasErrors(found)) return;
    setBusy('save');
    try {
      await api.save(userId, {
        firstName: values.firstName,
        lastName: values.lastName,
        nickname: values.nickname,
        phone: values.phone,
      });
      onSaved();
    } catch (error) {
      setMessage({ text: profileErrorMessage(error), tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={styles.editor}>
      <View style={styles.summary}>
        <Avatar url={avatarUrl} initials={initialsOf(profile)} size={112} />
        <TextLink
          label={t('profile.pickAvatar')}
          onPress={() => void changeAvatar(true)}
          disabled={busy !== null}
        />
        {profile.avatarPath ? (
          <TextLink
            label={t('profile.removeAvatar')}
            onPress={() => void changeAvatar(false)}
            disabled={busy !== null}
          />
        ) : null}
      </View>
      <TextField
        label={t('auth.fields.firstName')}
        value={values.firstName}
        onChangeText={set('firstName')}
        error={errors.firstName}
        autoCapitalize="words"
        autoComplete="given-name"
      />
      <TextField
        label={t('auth.fields.lastName')}
        value={values.lastName}
        onChangeText={set('lastName')}
        error={errors.lastName}
        autoCapitalize="words"
        autoComplete="family-name"
      />
      <TextField
        label={t('profile.fields.nickname')}
        value={values.nickname}
        onChangeText={set('nickname')}
        error={errors.nickname}
        maxLength={24}
      />
      <Text style={styles.hint}>{t('profile.hints.nickname')}</Text>
      <TextField
        label={t('auth.fields.phone')}
        value={values.phone}
        onChangeText={set('phone')}
        error={errors.phone}
        keyboardType="phone-pad"
        autoComplete="tel"
      />
      <View>
        <Text style={styles.label}>{t('profile.fields.birthdate')}</Text>
        <Text style={styles.readOnly}>{formatDay(profile.birthdate)}</Text>
        <Text style={styles.hint}>{t('profile.hints.birthdate')}</Text>
      </View>
      <FormMessage message={message?.text ?? null} tone={message?.tone} />
      <PrimaryButton
        label={t('common.save')}
        onPress={() => void save()}
        busy={busy === 'save'}
        disabled={busy === 'avatar'}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  summary: { alignItems: 'center', gap: spacing.xs },
  links: { flexDirection: 'row', justifyContent: 'center', gap: spacing.md },
  editor: { gap: spacing.md },
  avatar: { backgroundColor: colors.ink, borderWidth: 2, borderColor: colors.gold },
  initials: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.black },
  initialsText: { color: colors.gold, fontFamily: typography.family.heading },
  name: { color: colors.cream, fontSize: typography.size.lg, fontWeight: '600' },
  muted: { color: colors.cream, fontSize: typography.size.sm, textAlign: 'center' },
  error: { color: colors.danger, textAlign: 'center' },
  label: { color: colors.cream, fontSize: typography.size.sm },
  readOnly: {
    color: colors.cream,
    fontSize: typography.size.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
  },
  hint: { color: colors.cream, fontSize: typography.size.sm, opacity: 0.8 },
});
