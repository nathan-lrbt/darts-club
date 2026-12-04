/** Client-side checks for the account forms. The server enforces the same rules. */

export const MIN_PASSWORD_LENGTH = 10;

export interface SignUpValues {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  birthdate: string;
  phone: string;
  acceptTerms: boolean;
  acceptPrivacy: boolean;
}

export type FieldErrors<T> = Partial<Record<keyof T, string>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[0-9][0-9 ]{6,19}$/;

export const isEmail = (value: string): boolean => EMAIL.test(value.trim());

/** "31.12.2000" (or with / or -) to "2000-12-31"; null if it is not a real past date. */
export function parseBirthdate(input: string, today: Date = new Date()): string | null {
  const match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(input.trim());
  if (!match) return null;
  const [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return null;
  if (year < 1900 || date.getTime() > today.getTime()) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function validateSignIn(
  email: string,
  password: string,
): FieldErrors<{ email: string; password: string }> {
  const errors: FieldErrors<{ email: string; password: string }> = {};
  if (!isEmail(email)) errors.email = 'auth.errors.invalidEmail';
  if (!password) errors.password = 'auth.errors.required';
  return errors;
}

export function validatePassword(password: string): string | undefined {
  return password.length < MIN_PASSWORD_LENGTH ? 'auth.errors.passwordTooShort' : undefined;
}

export function validateCode(code: string): string | undefined {
  return /^\d{6}$/.test(code.trim()) ? undefined : 'auth.errors.invalidCode';
}

export function validateSignUp(
  values: SignUpValues,
  today: Date = new Date(),
): FieldErrors<SignUpValues> {
  const errors: FieldErrors<SignUpValues> = {};
  if (!values.firstName.trim()) errors.firstName = 'auth.errors.required';
  if (!values.lastName.trim()) errors.lastName = 'auth.errors.required';
  if (!isEmail(values.email)) errors.email = 'auth.errors.invalidEmail';
  const password = validatePassword(values.password);
  if (password) errors.password = password;
  if (!parseBirthdate(values.birthdate, today)) errors.birthdate = 'auth.errors.invalidBirthdate';
  if (values.phone.trim() && !PHONE.test(values.phone.trim()))
    errors.phone = 'auth.errors.invalidPhone';
  if (!values.acceptTerms || !values.acceptPrivacy)
    errors.acceptTerms = 'auth.errors.consentRequired';
  return errors;
}

export const hasErrors = (errors: object): boolean => Object.keys(errors).length > 0;

/**
 * Formats typed digits as DD.MM.YYYY. A dot is added only once the next digit is
 * typed, so backspace never gets stuck on a separator.
 */
export function formatBirthdateInput(text: string): string {
  const digits = text.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
  return `${digits.slice(0, 2)}.${digits.slice(2, 4)}.${digits.slice(4)}`;
}

/** A picked calendar date (device time zone) as DD.MM.YYYY. */
export function formatDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
}

/** Where the calendar opens: the typed date if valid, else 1 January 25 years ago. */
export function pickerStartDate(text: string, today: Date = new Date()): Date {
  const iso = parseBirthdate(text, today);
  if (iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y!, m! - 1, d!);
  }
  return new Date(today.getFullYear() - 25, 0, 1);
}

export interface ProfileValues {
  firstName: string;
  lastName: string;
  nickname: string;
  phone: string;
}

/** Letters (any alphabet), digits, spaces and . _ ' - ; 2 to 24 characters (as in the database). */
const NICKNAME = /^[\p{L}\p{N} ._'-]{2,24}$/u;
const MAX_NAME_LENGTH = 80;

const validateName = (value: string): string | undefined => {
  const name = value.trim();
  if (!name) return 'auth.errors.required';
  return name.length > MAX_NAME_LENGTH ? 'profile.errors.nameTooLong' : undefined;
};

export function validateProfile(values: ProfileValues): FieldErrors<ProfileValues> {
  const errors: FieldErrors<ProfileValues> = {};
  const firstName = validateName(values.firstName);
  if (firstName) errors.firstName = firstName;
  const lastName = validateName(values.lastName);
  if (lastName) errors.lastName = lastName;
  const nickname = values.nickname.trim();
  if (nickname && !NICKNAME.test(nickname)) errors.nickname = 'profile.errors.invalidNickname';
  const phone = values.phone.trim();
  if (phone && !PHONE.test(phone)) errors.phone = 'auth.errors.invalidPhone';
  return errors;
}

export function validateEmailChange(
  current: string | null,
  email: string,
  password: string,
): FieldErrors<{ email: string; password: string }> {
  const errors: FieldErrors<{ email: string; password: string }> = {};
  if (!isEmail(email)) errors.email = 'auth.errors.invalidEmail';
  else if (email.trim().toLowerCase() === current?.toLowerCase())
    errors.email = 'profile.errors.sameEmail';
  if (!password) errors.password = 'auth.errors.required';
  return errors;
}
