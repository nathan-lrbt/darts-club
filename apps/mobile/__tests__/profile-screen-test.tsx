import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ChangeEmailForm, type ChangeEmailDeps } from '@/components/ChangeEmail';
import { LanguageScope, LanguageSwitch } from '@/components/LanguageSwitch';
import { ProfileEditor, ProfileSummary } from '@/components/Profile';
import type { SecondFactor } from '@/lib/auth';
import { AuthFlowError } from '@/lib/authErrors';
import { i18n } from '@/lib/i18n';
import type { Profile, ProfileApi } from '@/lib/profile';

jest.mock('@/lib/supabase', () => ({
  supabase: { from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }) },
}));
jest.mock('@/lib/auth');

const profile = (over: Partial<Profile> = {}): Profile => ({
  firstName: 'Pia',
  lastName: 'Muster',
  nickname: 'piaM',
  phone: null,
  language: 'fr',
  avatarPath: null,
  birthdate: '2000-01-31',
  ...over,
});

function makeApi(initial: Profile = profile()) {
  return {
    load: jest.fn(async () => initial),
    save: jest.fn(async () => undefined),
    avatarUrl: jest.fn(async (path: string | null) => (path ? `https://signed/${path}` : null)),
    pickImage: jest.fn(async () => 'file:///p.jpg' as string | null),
    uploadAvatar: jest.fn(async () => 'user-1/new.jpg'),
    removeAvatar: jest.fn(async () => undefined),
  } satisfies ProfileApi;
}

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('fr');
  });
});

describe('ProfileSummary', () => {
  const renderSummary = (
    api: ReturnType<typeof makeApi>,
    handlers = { onEdit: jest.fn(), onChangeEmail: jest.fn() },
  ) =>
    render(
      <ProfileSummary
        api={api}
        userId="user-1"
        email="pia@example.test"
        refreshKey={0}
        {...handlers}
      />,
    );

  it('shows the name, nickname, initials and email, and opens the edit screens', async () => {
    const handlers = { onEdit: jest.fn(), onChangeEmail: jest.fn() };
    await renderSummary(makeApi(), handlers);
    expect(await screen.findByText('Pia Muster')).toBeTruthy();
    expect(screen.getByText('Pseudo : piaM')).toBeTruthy();
    expect(screen.getByText('PM')).toBeTruthy();
    expect(screen.getByText('pia@example.test')).toBeTruthy();
    await fireEvent.press(screen.getByRole('link', { name: 'Modifier mon profil' }));
    await fireEvent.press(screen.getByRole('link', { name: "Changer d'e-mail" }));
    expect(handlers.onEdit).toHaveBeenCalled();
    expect(handlers.onChangeEmail).toHaveBeenCalled();
  });

  it('shows the avatar through a signed link', async () => {
    const api = makeApi(profile({ avatarPath: 'user-1/a.jpg', nickname: null }));
    await renderSummary(api);
    const image = await screen.findByLabelText('Photo de profil');
    expect(image.props.source).toEqual({ uri: 'https://signed/user-1/a.jpg' });
    expect(screen.getByText('Pas encore de pseudo')).toBeTruthy();
  });

  it('says when the profile cannot be loaded', async () => {
    const api = makeApi();
    api.load.mockRejectedValueOnce(new Error('offline'));
    await renderSummary(api);
    expect(await screen.findByText(/Impossible de charger votre profil/)).toBeTruthy();
  });

  it('is rendered again in the new language by the language switch', async () => {
    await render(
      <>
        <LanguageScope>
          <ProfileSummary
            api={makeApi()}
            userId="user-1"
            email="pia@example.test"
            refreshKey={0}
            onEdit={jest.fn()}
            onChangeEmail={jest.fn()}
          />
        </LanguageScope>
        <LanguageSwitch userId="user-1" />
      </>,
    );
    expect(await screen.findByText('Pseudo : piaM')).toBeTruthy();
    await act(async () => await fireEvent.press(screen.getByRole('radio', { name: 'English' })));
    expect(await screen.findByText('Nickname: piaM')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Edit my profile' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Change email' })).toBeTruthy();
    expect(screen.queryByText('Pseudo : piaM')).toBeNull();
  });
});

describe('ProfileEditor', () => {
  const renderEditor = async (api: ReturnType<typeof makeApi>, onSaved = jest.fn()) => {
    await render(<ProfileEditor api={api} userId="user-1" onSaved={onSaved} />);
    await screen.findByDisplayValue('Pia');
    return onSaved;
  };

  it('prefills the fields, shows the birthdate read-only, and saves the changes', async () => {
    const api = makeApi();
    const onSaved = await renderEditor(api);
    expect(screen.getByText('31.01.2000')).toBeTruthy();
    expect(screen.getByText('Seul le club peut corriger votre date de naissance.')).toBeTruthy();
    expect(screen.queryByDisplayValue('31.01.2000')).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Pseudo (facultatif)'), 'Pia 180');
    await fireEvent.changeText(screen.getByLabelText('Téléphone (facultatif)'), '+41 79 123 45 67');
    await fireEvent.press(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.save).toHaveBeenCalledWith('user-1', {
      firstName: 'Pia',
      lastName: 'Muster',
      nickname: 'Pia 180',
      phone: '+41 79 123 45 67',
    });
  });

  it('checks the fields before saving', async () => {
    const api = makeApi();
    await renderEditor(api);
    await fireEvent.changeText(screen.getByLabelText('Prénom'), ' ');
    await fireEvent.changeText(screen.getByLabelText('Pseudo (facultatif)'), '<b>');
    await fireEvent.changeText(screen.getByLabelText('Téléphone (facultatif)'), 'abc');
    await fireEvent.press(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(screen.getByText('Champ obligatoire.')).toBeTruthy();
    expect(screen.getAllByText(/2 à 24 caractères/).length).toBeGreaterThan(0);
    expect(screen.getByText('Numéro invalide.')).toBeTruthy();
    expect(api.save).not.toHaveBeenCalled();
  });

  it('shows the server refusal (nickname taken)', async () => {
    const api = makeApi();
    api.save.mockRejectedValueOnce({ code: '23505', message: 'profiles_nickname_unique' });
    const onSaved = await renderEditor(api);
    await fireEvent.press(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Ce pseudo est déjà pris.')).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('uploads a new picture and shows it', async () => {
    const api = makeApi(profile({ avatarPath: 'user-1/old.jpg' }));
    await renderEditor(api);
    await fireEvent.press(screen.getByRole('link', { name: 'Choisir une photo' }));
    expect(await screen.findByText('Photo enregistrée.')).toBeTruthy();
    expect(api.uploadAvatar).toHaveBeenCalledWith('user-1', 'file:///p.jpg', 'user-1/old.jpg');
    expect(screen.getByLabelText('Photo de profil').props.source).toEqual({
      uri: 'https://signed/user-1/new.jpg',
    });
  });

  it('does nothing when no picture is picked', async () => {
    const api = makeApi();
    api.pickImage.mockResolvedValueOnce(null);
    await renderEditor(api);
    expect(screen.queryByRole('link', { name: 'Retirer la photo' })).toBeNull();
    await fireEvent.press(screen.getByRole('link', { name: 'Choisir une photo' }));
    expect(api.uploadAvatar).not.toHaveBeenCalled();
    expect(screen.queryByText('Photo enregistrée.')).toBeNull();
  });

  it('removes the picture, and reports a failed upload', async () => {
    const api = makeApi(profile({ avatarPath: 'user-1/old.jpg' }));
    await renderEditor(api);
    await fireEvent.press(screen.getByRole('link', { name: 'Retirer la photo' }));
    expect(await screen.findByLabelText('Pas de photo de profil')).toBeTruthy();
    expect(api.removeAvatar).toHaveBeenCalledWith('user-1', 'user-1/old.jpg');

    api.uploadAvatar.mockRejectedValueOnce(new Error('too big'));
    await fireEvent.press(screen.getByRole('link', { name: 'Choisir une photo' }));
    expect(await screen.findByText(/Impossible d'enregistrer la photo/)).toBeTruthy();
  });

  it('says when the profile cannot be loaded', async () => {
    const api = makeApi();
    api.load.mockRejectedValueOnce(new Error('offline'));
    await render(<ProfileEditor api={api} userId="user-1" onSaved={jest.fn()} />);
    expect(await screen.findByText(/Impossible de charger votre profil/)).toBeTruthy();
  });
});

describe('ChangeEmailForm', () => {
  const setup = async (deps: Partial<ChangeEmailDeps> = {}) => {
    const release = jest.fn();
    const props = {
      holdRedirects: jest.fn(() => release),
      refresh: jest.fn(async () => undefined),
      deps: {
        start: jest.fn(async (): Promise<SecondFactor> => 'email'),
        resend: jest.fn(async () => undefined),
        finish: jest.fn(async () => undefined),
        change: jest.fn(async () => undefined),
        ...deps,
      },
    };
    const view = await render(
      <ChangeEmailForm userId="user-1" email="pia@example.test" {...props} />,
    );
    return { ...props, release, view };
  };
  const fillForm = async (email = 'new@example.test', password = 'correct horse') => {
    await fireEvent.changeText(screen.getByLabelText('Nouvelle adresse e-mail'), email);
    await fireEvent.changeText(screen.getByLabelText('Mot de passe actuel'), password);
    await fireEvent.press(screen.getByRole('button', { name: 'Continuer' }));
  };

  it('re-authenticates with the password and a code, then asks for the new address', async () => {
    const { deps, holdRedirects, release, refresh } = await setup();
    expect(screen.getByText(/Votre adresse actuelle est pia@example.test/)).toBeTruthy();
    await fillForm();
    expect(holdRedirects).toHaveBeenCalled();
    expect(deps.start).toHaveBeenCalledWith('pia@example.test', 'correct horse');
    expect(await screen.findByText('Saisissez le code envoyé à pia@example.test.')).toBeTruthy();
    expect(release).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByLabelText('Code à 6 chiffres'), '123456');
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByText(/ouvrez les liens de confirmation/)).toBeTruthy();
    expect(screen.getByText(/new@example.test/)).toBeTruthy();
    expect(deps.finish).toHaveBeenCalledWith('user-1', '123456', 'email');
    expect(deps.change).toHaveBeenCalledWith('new@example.test');
    expect(release).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('uses the authenticator app instead of an email code when the account has one', async () => {
    const { deps } = await setup({
      start: jest.fn(async (): Promise<SecondFactor> => 'authenticator'),
    });
    await fillForm();
    expect(
      await screen.findByText(
        "Saisissez le code à 6 chiffres affiché par votre application d'authentification.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Saisissez le code envoyé/)).toBeNull();
    expect(screen.queryByRole('link', { name: /Renvoyer le code/ })).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Code à 6 chiffres'), '654321');
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByText(/ouvrez les liens de confirmation/)).toBeTruthy();
    expect(deps.finish).toHaveBeenCalledWith('user-1', '654321', 'authenticator');
    expect(deps.resend).not.toHaveBeenCalled();
  });

  it('checks the form first and never re-authenticates for the same address', async () => {
    const { deps, holdRedirects } = await setup();
    await fillForm('not-an-email', '');
    expect(screen.getByText('Adresse e-mail invalide.')).toBeTruthy();
    expect(screen.getByText('Champ obligatoire.')).toBeTruthy();
    await fillForm('PIA@example.test', 'pw');
    expect(screen.getByText("C'est déjà votre adresse.")).toBeTruthy();
    expect(deps.start).not.toHaveBeenCalled();
    expect(holdRedirects).not.toHaveBeenCalled();
  });

  it('stays on the form when the password is refused, and checks the session again', async () => {
    const { release, refresh } = await setup({
      start: jest.fn(async () => Promise.reject({ code: 'invalid_credentials' })),
    });
    await fillForm();
    expect(await screen.findByText('E-mail ou mot de passe incorrect.')).toBeTruthy();
    expect(screen.getByLabelText('Mot de passe actuel')).toBeTruthy();
    expect(release).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps the code step on a wrong code, and can resend it', async () => {
    const { deps, release } = await setup({
      finish: jest.fn(async () =>
        Promise.reject(new AuthFlowError('invalid', { attemptsLeft: 2 })),
      ),
    });
    await fillForm();
    await screen.findByLabelText('Code à 6 chiffres');
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmer' }));
    expect(screen.getByText('Code incorrect.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Code à 6 chiffres'), '000000');
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByText('Code incorrect. Essais restants : 2.')).toBeTruthy();
    expect(deps.change).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();

    expect(screen.getByRole('link', { name: /Renvoyer le code dans/ })).toBeTruthy();
  });

  it('resends the code once the countdown ends, and reports a failed resend', async () => {
    jest.useFakeTimers();
    try {
      const { deps } = await setup({
        resend: jest
          .fn()
          .mockResolvedValueOnce(undefined)
          .mockRejectedValueOnce({ code: 'over_email_send_rate_limit' }),
      });
      await fillForm();
      await screen.findByLabelText('Code à 6 chiffres');
      for (let i = 0; i < 60; i++) await act(async () => jest.advanceTimersByTime(1_000));
      await fireEvent.press(screen.getByRole('link', { name: 'Renvoyer le code' }));
      expect(deps.resend).toHaveBeenCalledTimes(1);
      expect(await screen.findByText('Code envoyé.')).toBeTruthy();
      for (let i = 0; i < 60; i++) await act(async () => jest.advanceTimersByTime(1_000));
      await fireEvent.press(screen.getByRole('link', { name: 'Renvoyer le code' }));
      expect(await screen.findByText(/Trop d'essais/)).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('reports a refused email change, still ending the hold', async () => {
    const { release, refresh } = await setup({
      change: jest.fn(async () => Promise.reject({ code: 'email_exists' })),
    });
    await fillForm();
    await fireEvent.changeText(await screen.findByLabelText('Code à 6 chiffres'), '123456');
    await fireEvent.press(screen.getByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByText(/Une erreur est survenue/)).toBeTruthy();
    expect(release).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('ends the hold when the screen is left mid-way', async () => {
    const { release, refresh, view } = await setup();
    await fillForm();
    await screen.findByLabelText('Code à 6 chiffres');
    await act(async () => {
      await view.unmount();
    });
    expect(release).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
