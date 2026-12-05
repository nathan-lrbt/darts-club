import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  AuthenticatorSettings,
  VerifyAuthenticatorForm,
  type AuthenticatorSettingsDeps,
} from '@/components/Authenticator';
import { AuthFlowError } from '@/lib/authErrors';

const enrollment = { factorId: 'new', secret: 'ABCDEFGHIJKLMNOP', uri: 'otpauth://totp/x' };

const typeCode = async (code: string) =>
  fireEvent.changeText(screen.getByLabelText('Code à 6 chiffres'), code);
const press = async (name: string | RegExp) =>
  fireEvent.press(screen.getByRole('button', { name }));

describe('VerifyAuthenticatorForm', () => {
  const setup = async (verify = jest.fn(async () => undefined)) => {
    const deps = { verify, signOut: jest.fn(async () => undefined) };
    const refresh = jest.fn(async () => undefined);
    await render(<VerifyAuthenticatorForm refresh={refresh} deps={deps} />);
    return { deps, refresh };
  };

  it('checks the code from the app, then the session again', async () => {
    const { deps, refresh } = await setup();
    expect(screen.getByText(/Demandez au club de la réinitialiser/)).toBeTruthy();
    await press('Confirmer');
    expect(deps.verify).not.toHaveBeenCalled();
    await typeCode('123456');
    await press('Confirmer');
    expect(deps.verify).toHaveBeenCalledWith('123456');
    expect(refresh).toHaveBeenCalled();
  });

  it('shows why a code was refused and clears it', async () => {
    const verify = jest
      .fn()
      .mockRejectedValueOnce(new AuthFlowError('invalid'))
      .mockRejectedValueOnce(new AuthFlowError('locked', { lockedUntil: '2026-12-05T17:30:00Z' }));
    const { refresh } = await setup(verify);
    await typeCode('111111');
    await press('Confirmer');
    expect(await screen.findByText('Code incorrect.')).toBeTruthy();
    expect(screen.getByLabelText('Code à 6 chiffres').props.value).toBe('');
    await typeCode('222222');
    await press('Confirmer');
    expect(await screen.findByText('Trop de codes erronés. Réessayez après 18:30.')).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('can switch to another account', async () => {
    const { deps } = await setup();
    await fireEvent.press(screen.getByRole('link', { name: 'Utiliser un autre compte' }));
    expect(deps.signOut).toHaveBeenCalled();
  });
});

describe('AuthenticatorSettings', () => {
  const setup = async (
    overrides: Partial<AuthenticatorSettingsDeps> = {},
    email = 'pia@example.test',
  ) => {
    const release = jest.fn();
    const deps: AuthenticatorSettingsDeps = {
      current: jest.fn(async () => null),
      start: jest.fn(async () => 'email' as const),
      resend: jest.fn(async () => undefined),
      finish: jest.fn(async () => undefined),
      enroll: jest.fn(async () => enrollment),
      confirm: jest.fn(async () => undefined),
      remove: jest.fn(async () => undefined),
      openLink: jest.fn(async () => true),
      ...overrides,
    };
    const props = {
      holdRedirects: jest.fn(() => release),
      refresh: jest.fn(async () => undefined),
    };
    const view = await render(
      <AuthenticatorSettings userId="user-1" email={email} {...props} deps={deps} />,
    );
    return { deps, release, view, ...props };
  };
  const enterPassword = async (password = 'correct horse') => {
    await fireEvent.changeText(screen.getByLabelText('Mot de passe actuel'), password);
    await press('Continuer');
  };

  it('turns it on: password, emailed code, then the setup with the first code', async () => {
    const { deps, holdRedirects, release, refresh } = await setup();
    expect(await screen.findByText(/Désactivée : un nouvel appareil est confirmé/)).toBeTruthy();
    await press('Activer');
    await press('Continuer');
    expect(screen.getByText('Champ obligatoire.')).toBeTruthy();
    expect(deps.start).not.toHaveBeenCalled();

    await enterPassword();
    expect(holdRedirects).toHaveBeenCalled();
    expect(deps.start).toHaveBeenCalledWith('pia@example.test', 'correct horse');
    expect(await screen.findByText('Saisissez le code envoyé à pia@example.test.')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Renvoyer le code dans/ })).toBeTruthy();

    await typeCode('123456');
    await press('Confirmer');
    expect(deps.finish).toHaveBeenCalledWith('user-1', '123456', 'email');
    expect(await screen.findByTestId('authenticator-qr')).toBeTruthy();
    expect(screen.getByText('Clé : ABCD EFGH IJKL MNOP')).toBeTruthy();
    await fireEvent.press(
      screen.getByRole('link', { name: "Ouvrir dans mon application d'authentification" }),
    );
    expect(deps.openLink).toHaveBeenCalledWith('otpauth://totp/x');
    expect(release).not.toHaveBeenCalled();

    await typeCode('654321');
    await press('Confirmer');
    expect(deps.confirm).toHaveBeenCalledWith('new', '654321');
    expect(await screen.findByText(/Application d'authentification activée/)).toBeTruthy();
    expect(release).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps the setup on a wrong first code', async () => {
    const { deps } = await setup({
      confirm: jest.fn().mockRejectedValueOnce(new AuthFlowError('invalid')),
    });
    await press(await screen.findByText('Activer').then(() => 'Activer'));
    await enterPassword();
    await typeCode('123456');
    await press('Confirmer');
    await screen.findByTestId('authenticator-qr');
    await typeCode('000000');
    await press('Confirmer');
    expect(await screen.findByText('Code incorrect.')).toBeTruthy();
    expect(screen.getByTestId('authenticator-qr')).toBeTruthy();
    expect(deps.confirm).toHaveBeenCalledTimes(1);
  });

  it('turns it off after re-authenticating with the authenticator itself', async () => {
    const { deps, release, refresh } = await setup({
      current: jest.fn(async () => 'app'),
      start: jest.fn(async () => 'authenticator' as const),
    });
    expect(await screen.findByText(/Activée : chaque nouvelle connexion/)).toBeTruthy();
    await press('Désactiver');
    await enterPassword();
    expect(
      await screen.findByText(
        "Saisissez le code à 6 chiffres affiché par votre application d'authentification.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Renvoyer le code/ })).toBeNull();
    await press('Confirmer');
    expect(screen.getByText('Code incorrect.')).toBeTruthy();
    expect(deps.finish).not.toHaveBeenCalled();
    await typeCode('123456');
    await press('Confirmer');
    expect(deps.finish).toHaveBeenCalledWith('user-1', '123456', 'authenticator');
    expect(deps.remove).toHaveBeenCalledWith('app');
    expect(deps.enroll).not.toHaveBeenCalled();
    expect(await screen.findByText(/Application d'authentification désactivée/)).toBeTruthy();
    expect(release).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('stays on the password step when it is refused, and checks the session again', async () => {
    const { release, refresh } = await setup({
      start: jest.fn(async () => Promise.reject({ code: 'invalid_credentials' })),
    });
    await press(await screen.findByText('Activer').then(() => 'Activer'));
    await enterPassword();
    expect(await screen.findByText('E-mail ou mot de passe incorrect.')).toBeTruthy();
    expect(screen.getByLabelText('Mot de passe actuel')).toBeTruthy();
    expect(release).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps the code step on a wrong code', async () => {
    const { deps } = await setup({
      finish: jest.fn().mockRejectedValueOnce(new AuthFlowError('invalid', { attemptsLeft: 2 })),
    });
    await press(await screen.findByText('Activer').then(() => 'Activer'));
    await enterPassword();
    await typeCode('000000');
    await press('Confirmer');
    expect(await screen.findByText('Code incorrect. Essais restants : 2.')).toBeTruthy();
    expect(deps.enroll).not.toHaveBeenCalled();
  });

  it('resends the emailed code once the countdown ends, and reports a failed resend', async () => {
    jest.useFakeTimers();
    try {
      const { deps } = await setup({
        resend: jest
          .fn()
          .mockResolvedValueOnce(undefined)
          .mockRejectedValueOnce({ code: 'over_email_send_rate_limit' }),
      });
      await act(async () => undefined);
      await press('Activer');
      await enterPassword();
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

  it('offers a retry when the state cannot be loaded', async () => {
    const current = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(null);
    await setup({ current });
    expect(
      await screen.findByText('Chargement impossible. Vérifiez votre connexion.'),
    ).toBeTruthy();
    await press('Réessayer');
    expect(await screen.findByText(/Désactivée/)).toBeTruthy();
  });

  it('ends the hold when the screen is left mid-way', async () => {
    const { view, release, refresh } = await setup();
    await press(await screen.findByText('Activer').then(() => 'Activer'));
    await enterPassword();
    await screen.findByLabelText('Code à 6 chiffres');
    await act(async () => view.unmount());
    expect(release).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('does nothing without a known email address', async () => {
    const { deps } = await setup({}, null as unknown as string);
    await press(await screen.findByText('Activer').then(() => 'Activer'));
    await enterPassword();
    expect(deps.start).not.toHaveBeenCalled();
  });
});
