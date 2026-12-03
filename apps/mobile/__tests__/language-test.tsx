import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Pressable, Text } from 'react-native';
import { getLocales } from 'expo-localization';
import * as SecureStore from 'expo-secure-store';
import { LanguageScope, LanguageSwitch } from '@/components/LanguageSwitch';
import { TextField } from '@/components/form';
import { i18n, t } from '@/lib/i18n';
import {
  applyInitialLanguage,
  initialLanguage,
  LANGUAGE_KEY,
  setLanguage,
  useLanguage,
} from '@/lib/language';

const mockEq = jest.fn(async () => ({ error: null }));
const mockUpdate = jest.fn(() => ({ eq: mockEq }));
const mockFrom = jest.fn((_table: string) => ({ update: mockUpdate }));
jest.mock('@/lib/supabase', () => ({ supabase: { from: (t: string) => mockFrom(t) } }));

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;
const locales = getLocales as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  store.clear();
  locales.mockReturnValue([{ languageTag: 'fr-CH' }]);
});
afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('fr');
  });
});

describe('initialLanguage', () => {
  it('uses the saved choice first', () => {
    store.set(LANGUAGE_KEY, 'en');
    expect(initialLanguage()).toBe('en');
  });
  it('otherwise follows the device, French by default', () => {
    store.set(LANGUAGE_KEY, 'de');
    locales.mockReturnValue([{ languageTag: 'de-CH' }, { languageTag: 'en-GB' }]);
    expect(initialLanguage()).toBe('en');
    locales.mockReturnValue([{ languageTag: 'it-CH' }]);
    expect(initialLanguage()).toBe('fr');
  });
  it('copes with an unreadable store', () => {
    (SecureStore.getItem as jest.Mock).mockImplementationOnce(() => {
      throw new Error('locked');
    });
    locales.mockReturnValue([{ languageTag: 'en-US' }]);
    expect(initialLanguage()).toBe('en');
  });
  it('is applied at startup', () => {
    store.set(LANGUAGE_KEY, 'en');
    applyInitialLanguage();
    expect(i18n.language).toBe('en');
  });
});

describe('setLanguage', () => {
  it('switches now and remembers the choice on the device', async () => {
    await setLanguage('en');
    expect(i18n.language).toBe('en');
    expect(store.get(LANGUAGE_KEY)).toBe('en');
    expect(mockFrom).not.toHaveBeenCalled();
  });
  it('saves it on the profile of a signed-in player', async () => {
    await setLanguage('en', 'user-1');
    expect(mockFrom).toHaveBeenCalledWith('profiles');
    expect(mockUpdate).toHaveBeenCalledWith({ language: 'en' });
    expect(mockEq).toHaveBeenCalledWith('id', 'user-1');
  });
});

describe('LanguageSwitch', () => {
  it('shows both languages, named in themselves, and switches at once', async () => {
    await render(<LanguageSwitch userId="user-1" />);
    const fr = screen.getByRole('radio', { name: 'Français' });
    const en = screen.getByRole('radio', { name: 'English' });
    expect(fr.props.accessibilityState.selected).toBe(true);
    await act(async () => await fireEvent.press(en));
    expect(i18n.language).toBe('en');
    expect(screen.getByRole('radio', { name: 'English' }).props.accessibilityState.selected).toBe(
      true,
    );
    expect(screen.getByLabelText('Language')).toBeTruthy();
    expect(mockEq).toHaveBeenCalledWith('id', 'user-1');
  });
  it('does nothing for the current language', async () => {
    await render(<LanguageSwitch />);
    await act(async () => await fireEvent.press(screen.getByRole('radio', { name: 'Français' })));
    expect(store.has(LANGUAGE_KEY)).toBe(false);
  });
});

describe('LanguageScope', () => {
  function Counter() {
    const [n, setN] = useState(0);
    useLanguage();
    return (
      <Pressable onPress={() => setN(n + 1)}>
        <Text>
          {t('tabs.account')} {n}
        </Text>
      </Pressable>
    );
  }
  it('renders the screen again in the new language', async () => {
    await render(
      <LanguageScope>
        <Counter />
      </LanguageScope>,
    );
    await fireEvent.press(screen.getByText('Mon compte 0'));
    expect(screen.getByText('Mon compte 1')).toBeTruthy();
    await act(async () => {
      await i18n.changeLanguage('en');
    });
    expect(screen.getByText('My account 0')).toBeTruthy();
  });
});

describe('TextField', () => {
  it('does not capitalise the first letter unless asked', async () => {
    await render(
      <>
        <TextField label="Email" value="" onChangeText={() => {}} />
        <TextField label="Nom" value="" onChangeText={() => {}} autoCapitalize="words" />
      </>,
    );
    expect(screen.getByLabelText('Email').props.autoCapitalize).toBe('none');
    expect(screen.getByLabelText('Nom').props.autoCapitalize).toBe('words');
  });
});
