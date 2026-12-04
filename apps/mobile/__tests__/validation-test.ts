import {
  hasErrors,
  isEmail,
  parseBirthdate,
  validateCode,
  validateEmailChange,
  validatePassword,
  validateProfile,
  validateSignIn,
  validateSignUp,
  type SignUpValues,
} from '@/lib/validation';

const today = new Date('2026-12-05T12:00:00Z');
const valid: SignUpValues = {
  firstName: 'Pia',
  lastName: 'Rossi',
  email: 'pia@example.test',
  password: 'correct horse',
  birthdate: '31.12.2000',
  phone: '',
  acceptTerms: true,
  acceptPrivacy: true,
};

describe('parseBirthdate', () => {
  it.each([
    ['31.12.2000', '2000-12-31'],
    ['1/2/1990', '1990-02-01'],
    [' 29-02-2004 ', '2004-02-29'],
  ])('reads %s', (input, iso) => expect(parseBirthdate(input, today)).toBe(iso));

  it.each(['31.02.2000', '2000-12-31', '12.2000', '01.01.1899', '06.12.2026', 'abc', ''])(
    'rejects %s',
    (input) => expect(parseBirthdate(input, today)).toBeNull(),
  );

  it('defaults to the current date', () => expect(parseBirthdate('01.01.3000')).toBeNull());
});

describe('validateSignUp', () => {
  it('accepts valid values', () => expect(validateSignUp(valid, today)).toEqual({}));

  it('reports every invalid field', () => {
    expect(
      validateSignUp(
        {
          ...valid,
          firstName: ' ',
          lastName: '',
          email: 'x@',
          password: 'short',
          birthdate: '1.1',
          phone: 'abc',
          acceptPrivacy: false,
        },
        today,
      ),
    ).toEqual({
      firstName: 'auth.errors.required',
      lastName: 'auth.errors.required',
      email: 'auth.errors.invalidEmail',
      password: 'auth.errors.passwordTooShort',
      birthdate: 'auth.errors.invalidBirthdate',
      phone: 'auth.errors.invalidPhone',
      acceptTerms: 'auth.errors.consentRequired',
    });
  });

  it('accepts an international phone number and requires both consents', () => {
    expect(validateSignUp({ ...valid, phone: '+41 79 123 45 67' }, today)).toEqual({});
    expect(validateSignUp({ ...valid, acceptTerms: false }, today).acceptTerms).toBe(
      'auth.errors.consentRequired',
    );
  });

  it('uses the current date by default', () => expect(validateSignUp(valid)).toEqual({}));
});

describe('small validators', () => {
  it('checks sign-in fields', () => {
    expect(validateSignIn('pia@example.test', 'x')).toEqual({});
    expect(validateSignIn('pia', '')).toEqual({
      email: 'auth.errors.invalidEmail',
      password: 'auth.errors.required',
    });
  });
  it('checks passwords, codes and emails', () => {
    expect(validatePassword('1234567890')).toBeUndefined();
    expect(validatePassword('123456789')).toBe('auth.errors.passwordTooShort');
    expect(validateCode(' 123456 ')).toBeUndefined();
    expect(validateCode('12345a')).toBe('auth.errors.invalidCode');
    expect(isEmail(' a@b.ch ')).toBe(true);
    expect(hasErrors({})).toBe(false);
    expect(hasErrors({ a: 'x' })).toBe(true);
  });
});

describe('validateProfile', () => {
  const base = { firstName: 'Pia', lastName: 'Rossi', nickname: '', phone: '' };
  it('accepts names with an optional nickname and phone', () => {
    expect(validateProfile(base)).toEqual({});
    expect(
      validateProfile({ ...base, nickname: "Zoé O'Neil_2.0", phone: '+41 79 123 45 67' }),
    ).toEqual({});
  });
  it('requires the names, at most 80 characters', () => {
    expect(validateProfile({ ...base, firstName: ' ', lastName: 'x'.repeat(81) })).toEqual({
      firstName: 'auth.errors.required',
      lastName: 'profile.errors.nameTooLong',
    });
  });
  it('checks the nickname and phone like the database', () => {
    for (const nickname of ['a', 'x'.repeat(25), '<b>', 'pia@club']) {
      expect(validateProfile({ ...base, nickname }).nickname).toBe(
        'profile.errors.invalidNickname',
      );
    }
    expect(validateProfile({ ...base, phone: '12ab' }).phone).toBe('auth.errors.invalidPhone');
  });
});

describe('validateEmailChange', () => {
  it('needs a new valid address and the password', () => {
    expect(validateEmailChange('pia@example.test', 'new@example.test', 'pw')).toEqual({});
    expect(validateEmailChange('pia@example.test', 'nope', '')).toEqual({
      email: 'auth.errors.invalidEmail',
      password: 'auth.errors.required',
    });
    expect(validateEmailChange('pia@example.test', ' PIA@example.test ', 'pw')).toEqual({
      email: 'profile.errors.sameEmail',
    });
    expect(validateEmailChange(null, 'new@example.test', 'pw')).toEqual({});
  });
});
