import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as auth from '@/lib/auth';
import { AuthFlowError } from '@/lib/authErrors';
import { useAuth } from '@/lib/session';
import SignIn from '@/app/(auth)/sign-in';
import SignUp from '@/app/(auth)/sign-up';
import ConfirmEmail from '@/app/(auth)/confirm-email';
import ForgotPassword from '@/app/(auth)/forgot-password';
import VerifyDevice from '@/app/verify-device';
import Account from '@/app/(tabs)/account';

jest.mock('@/lib/auth');
jest.mock('@/lib/session', () => ({ useAuth: jest.fn() }));
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  // Runs the focus callback once, like a screen coming into view.
  useFocusEffect: (callback: () => void) =>
    jest.requireActual('react').useEffect(callback, [callback]),
}));
jest.mock('@/lib/rewards', () => ({
  rewardsApi: {
    wallet: async () => ({ badges: [], statuses: [], available: [], redeemed: [], expired: [] }),
  },
}));

const m = auth as jest.Mocked<typeof auth>;
const refresh = jest.fn(async () => {});
const release = jest.fn();
const holdRedirects = jest.fn(() => release);

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  (useAuth as jest.Mock).mockReturnValue({
    userId: 'user-1',
    email: 'pia@example.test',
    refresh,
    holdRedirects,
  });
});

const type = async (label: string, text: string) =>
  fireEvent.changeText(screen.getByLabelText(label), text);
const press = async (text: string) => fireEvent.press(screen.getByText(text));

describe('sign-in', () => {
  it('validates, then signs in', async () => {
    await render(<SignIn />);
    await press('Se connecter');
    expect(screen.getByText('Adresse e-mail invalide.')).toBeTruthy();
    expect(screen.getByText('Champ obligatoire.')).toBeTruthy();
    expect(m.signIn).not.toHaveBeenCalled();

    await type('Adresse e-mail', 'pia@example.test');
    await type('Mot de passe', 'secret password');
    await press('Se connecter');
    expect(m.signIn).toHaveBeenCalledWith('pia@example.test', 'secret password');
  });

  it('shows a generic message for wrong credentials', async () => {
    m.signIn.mockRejectedValueOnce({ code: 'invalid_credentials' });
    await render(<SignIn />);
    await type('Adresse e-mail', 'pia@example.test');
    await type('Mot de passe', 'nope');
    await press('Se connecter');
    expect(screen.getByText('E-mail ou mot de passe incorrect.')).toBeTruthy();
  });

  it('sends an unconfirmed address to the confirmation screen', async () => {
    m.signIn.mockRejectedValueOnce({ code: 'email_not_confirmed' });
    await render(<SignIn />);
    await type('Adresse e-mail', ' pia@example.test ');
    await type('Mot de passe', 'pw');
    await press('Se connecter');
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/confirm-email',
      params: { email: 'pia@example.test', resend: '1' },
    });
  });

  it('links to the reset and sign-up screens', async () => {
    await render(<SignIn />);
    await press('Mot de passe oublié ?');
    await press('Pas encore de compte ? Créer un compte');
    expect(mockRouter.push.mock.calls).toEqual([['/forgot-password'], ['/sign-up']]);
  });
});

describe('sign-up', () => {
  async function fill() {
    await type('Prénom', 'Pia');
    await type('Nom', 'Rossi');
    await type('Adresse e-mail', 'pia@example.test');
    await type('Mot de passe', 'correct horse');
    await type('Date de naissance (JJ.MM.AAAA)', '31122000');
    await type('Téléphone (facultatif)', '+41 79 123 45 67');
  }

  it('requires the terms and privacy policy', async () => {
    await render(<SignUp />);
    await fill();
    await press('Créer mon compte');
    expect(
      screen.getByText('Vous devez accepter les conditions et la politique de confidentialité.'),
    ).toBeTruthy();
    expect(m.signUp).not.toHaveBeenCalled();
  });

  it('creates the account and goes to the confirmation screen', async () => {
    await render(<SignUp />);
    await fill();
    await fireEvent(
      screen.getByLabelText("J'accepte les conditions d'utilisation"),
      'valueChange',
      true,
    );
    await fireEvent(
      screen.getByLabelText("J'accepte la politique de confidentialité"),
      'valueChange',
      true,
    );
    await press('Créer mon compte');
    expect(m.signUp).toHaveBeenCalledWith(
      expect.objectContaining({ firstName: 'Pia', acceptTerms: true, acceptPrivacy: true }),
    );
    expect(mockRouter.replace).toHaveBeenCalledWith({
      pathname: '/confirm-email',
      params: { email: 'pia@example.test' },
    });
  });

  it('shows the minimum age from the server', async () => {
    m.signUp.mockRejectedValueOnce({ message: 'underage:16' });
    await render(<SignUp />);
    await fill();
    await fireEvent(
      screen.getByLabelText("J'accepte les conditions d'utilisation"),
      'valueChange',
      true,
    );
    await fireEvent(
      screen.getByLabelText("J'accepte la politique de confidentialité"),
      'valueChange',
      true,
    );
    await press('Créer mon compte');
    expect(screen.getByText('Vous devez avoir au moins 16 ans.')).toBeTruthy();
  });

  it('shows field errors and goes back to sign-in', async () => {
    await render(<SignUp />);
    await type('Mot de passe', 'short');
    await press('Créer mon compte');
    expect(screen.getByText('Au moins 10 caractères.')).toBeTruthy();
    await press('Déjà un compte ? Se connecter');
    expect(mockRouter.back).toHaveBeenCalled();
  });
});

describe('confirm email', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('confirms with the emailed code', async () => {
    mockParams = { email: 'pia@example.test' };
    await render(<ConfirmEmail />);
    expect(screen.getByText(/Nous avons envoyé un code à pia@example.test/)).toBeTruthy();
    expect(m.resendSignUp).not.toHaveBeenCalled();
    await press('Confirmer');
    expect(screen.getByText('Code incorrect.')).toBeTruthy();
    await type('Code à 6 chiffres', '123456');
    await press('Confirmer');
    expect(m.confirmSignUp).toHaveBeenCalledWith('pia@example.test', '123456');
  });

  it('reports a wrong or expired code', async () => {
    m.confirmSignUp.mockRejectedValueOnce({ code: 'otp_expired' });
    mockParams = { email: 'pia@example.test' };
    await render(<ConfirmEmail />);
    await type('Code à 6 chiffres', '123456');
    await press('Confirmer');
    expect(screen.getByText(/connectez-vous si votre adresse est déjà confirmée/)).toBeTruthy();
    await press('Déjà un compte ? Se connecter');
    expect(mockRouter.replace).toHaveBeenCalledWith('/sign-in');
  });

  it('reports other confirmation errors as usual', async () => {
    m.confirmSignUp.mockRejectedValueOnce({ code: 'over_request_rate_limit' });
    mockParams = { email: 'pia@example.test' };
    await render(<ConfirmEmail />);
    await type('Code à 6 chiffres', '123456');
    await press('Confirmer');
    expect(screen.getByText("Trop d'essais. Patientez quelques minutes.")).toBeTruthy();
  });

  it('sends a new code once when coming from sign-in, then counts down', async () => {
    mockParams = { email: 'pia@example.test', resend: '1' };
    await render(<ConfirmEmail />);
    await act(async () => {});
    expect(m.resendSignUp).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText(
        "Si cette adresse attend une confirmation, un nouveau code vient d'être envoyé.",
      ),
    ).toBeTruthy();
    expect(screen.getByText('Renvoyer le code dans 60 s')).toBeTruthy();
    for (let i = 0; i < 60; i++) await act(async () => jest.advanceTimersByTime(1_000));
    await press('Renvoyer le code');
    expect(m.resendSignUp).toHaveBeenCalledTimes(2);
  });

  it('reports a failed resend', async () => {
    m.resendSignUp.mockRejectedValueOnce({ code: 'over_email_send_rate_limit' });
    mockParams = {};
    await render(<ConfirmEmail />);
    await press('Renvoyer le code');
    expect(screen.getByText("Trop d'essais. Patientez quelques minutes.")).toBeTruthy();
    expect(m.resendSignUp).toHaveBeenCalledWith('');
  });
});

describe('forgot password', () => {
  async function toResetStep() {
    await render(<ForgotPassword />);
    await type('Adresse e-mail', 'pia@example.test');
    await press('Envoyer le code');
  }

  it('asks for a valid email first', async () => {
    await render(<ForgotPassword />);
    await press('Envoyer le code');
    expect(screen.getByText('Adresse e-mail invalide.')).toBeTruthy();
    expect(m.requestPasswordReset).not.toHaveBeenCalled();
  });

  it('shows the same confirmation whether or not the account exists', async () => {
    await toResetStep();
    expect(m.requestPasswordReset).toHaveBeenCalledWith('pia@example.test');
    expect(
      screen.getByText("Si un compte existe pour pia@example.test, un code vient d'être envoyé."),
    ).toBeTruthy();
  });

  it('reports a failed request', async () => {
    m.requestPasswordReset.mockRejectedValueOnce({ code: 'over_email_send_rate_limit' });
    await toResetStep();
    expect(screen.getByText("Trop d'essais. Patientez quelques minutes.")).toBeTruthy();
  });

  it('verifies the code, sets the password, then lets the session take over', async () => {
    await toResetStep();
    await press('Changer le mot de passe');
    expect(screen.getByText('Code incorrect.')).toBeTruthy();
    await type('Code à 6 chiffres', '654321');
    await type('Nouveau mot de passe', 'a new password');
    await press('Changer le mot de passe');
    expect(holdRedirects).toHaveBeenCalled();
    expect(m.verifyResetCode).toHaveBeenCalledWith('pia@example.test', '654321');
    expect(m.setNewPassword).toHaveBeenCalledWith('a new password');
    expect(release).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });

  it('keeps an accepted code when the new password is refused', async () => {
    m.setNewPassword.mockRejectedValueOnce({ code: 'weak_password' });
    await toResetStep();
    await type('Code à 6 chiffres', '654321');
    await type('Nouveau mot de passe', 'password123');
    await press('Changer le mot de passe');
    expect(
      screen.getByText('Mot de passe trop faible ou connu des pirates. Choisissez-en un autre.'),
    ).toBeTruthy();
    expect(release).not.toHaveBeenCalled();
    await type('Nouveau mot de passe', 'a much better one');
    await press('Changer le mot de passe');
    expect(m.verifyResetCode).toHaveBeenCalledTimes(1);
    expect(m.setNewPassword).toHaveBeenLastCalledWith('a much better one');
  });

  it('releases the hold if the screen is left mid-way', async () => {
    m.setNewPassword.mockRejectedValueOnce({ code: 'weak_password' });
    await toResetStep();
    await type('Code à 6 chiffres', '654321');
    await type('Nouveau mot de passe', 'password123');
    await press('Changer le mot de passe');
    await act(async () => screen.unmount());
    expect(release).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });

  it('does nothing on leaving when no code was entered', async () => {
    await render(<ForgotPassword />);
    await act(async () => screen.unmount());
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('verify device', () => {
  it('sends the code on opening and verifies it', async () => {
    await render(<VerifyDevice />);
    await act(async () => {});
    expect(m.requestDeviceCode).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/saisissez le code envoyé à pia@example.test/)).toBeTruthy();
    await press('Confirmer');
    expect(m.verifyDeviceCode).not.toHaveBeenCalled();
    await type('Code à 6 chiffres', '123456');
    await press('Confirmer');
    expect(m.verifyDeviceCode).toHaveBeenCalledWith('user-1', '123456');
    expect(refresh).toHaveBeenCalled();
  });

  it('shows attempts left and request failures', async () => {
    m.requestDeviceCode.mockRejectedValueOnce(new AuthFlowError('rate_limited'));
    m.verifyDeviceCode.mockRejectedValueOnce(new AuthFlowError('invalid', { attemptsLeft: 3 }));
    (useAuth as jest.Mock).mockReturnValue({
      userId: 'user-1',
      email: null,
      refresh,
      holdRedirects,
    });
    await render(<VerifyDevice />);
    await act(async () => {});
    expect(screen.getByText("Trop d'essais. Patientez quelques minutes.")).toBeTruthy();
    await type('Code à 6 chiffres', '000000');
    await press('Confirmer');
    expect(screen.getByText('Code incorrect. Essais restants : 3.')).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('resends the code after the countdown', async () => {
    jest.useFakeTimers();
    try {
      await render(<VerifyDevice />);
      await act(async () => {});
      expect(screen.getByText('Renvoyer le code dans 60 s')).toBeTruthy();
      for (let i = 0; i < 60; i++) await act(async () => jest.advanceTimersByTime(1_000));
      await press('Renvoyer le code');
      expect(m.requestDeviceCode).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('can switch to another account', async () => {
    await render(<VerifyDevice />);
    await press('Utiliser un autre compte');
    expect(m.signOut).toHaveBeenCalled();
  });
});

describe('account tab', () => {
  it('shows the address and signs out', async () => {
    await render(<Account />);
    expect(screen.getByText('pia@example.test')).toBeTruthy();
    await press('Se déconnecter');
    expect(m.signOut).toHaveBeenCalled();
  });

  it('shows the badges and opens the wallet', async () => {
    await render(<Account />);
    expect(await screen.findByText('Pas encore de badge.')).toBeTruthy();
    await press('Mes récompenses');
    expect(mockRouter.push).toHaveBeenCalledWith('/wallet');
  });

  it('signs out of all devices, reporting failures', async () => {
    m.signOutEverywhere.mockRejectedValueOnce(new Error('offline'));
    await render(<Account />);
    await press('Se déconnecter de tous les appareils');
    expect(m.signOutEverywhere).toHaveBeenCalledWith('user-1');
    expect(screen.getByText('Une erreur est survenue. Vérifiez votre connexion.')).toBeTruthy();
    await press('Se déconnecter de tous les appareils');
    expect(m.signOutEverywhere).toHaveBeenCalledTimes(2);
  });
});
