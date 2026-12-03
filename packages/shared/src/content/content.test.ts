import { describe, expect, it } from 'vitest';
import { detectLanguage, isLocalizedText, localize } from './index';

describe('localize', () => {
  it('returns the requested language', () => {
    expect(localize({ fr: 'Bonjour', en: 'Hello' }, 'en')).toBe('Hello');
    expect(localize({ fr: 'Bonjour', en: 'Hello' }, 'fr')).toBe('Bonjour');
  });

  it('falls back to French when English is missing, null or blank', () => {
    expect(localize({ fr: 'Bonjour' }, 'en')).toBe('Bonjour');
    expect(localize({ fr: 'Bonjour', en: null }, 'en')).toBe('Bonjour');
    expect(localize({ fr: 'Bonjour', en: '  ' }, 'en')).toBe('Bonjour');
  });

  it('returns an empty string for missing content', () => {
    expect(localize(null, 'fr')).toBe('');
    expect(localize(undefined, 'en')).toBe('');
  });
});

describe('isLocalizedText', () => {
  it.each([[{ fr: 'a' }], [{ fr: 'a', en: 'b' }], [{ fr: 'a', en: null }]])('accepts %j', (v) => {
    expect(isLocalizedText(v)).toBe(true);
  });

  it.each([
    [null],
    ['fr'],
    [[]],
    [{}],
    [{ fr: '' }],
    [{ fr: ' ' }],
    [{ en: 'b' }],
    [{ fr: 'a', en: 3 }],
    [{ fr: 'a', de: 'c' }],
  ])('rejects %j', (v) => {
    expect(isLocalizedText(v)).toBe(false);
  });
});

describe('detectLanguage', () => {
  it('uses English when the device prefers English', () => {
    expect(detectLanguage(['en-GB'])).toBe('en');
    expect(detectLanguage(['de-CH', 'en_US', 'fr-CH'])).toBe('en');
  });

  it('defaults to French otherwise', () => {
    expect(detectLanguage(['fr-CH', 'en-US'])).toBe('fr');
    expect(detectLanguage(['de-CH', 'it-CH'])).toBe('fr');
    expect(detectLanguage([])).toBe('fr');
  });
});
