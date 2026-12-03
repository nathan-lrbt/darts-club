import { describe, expect, it } from 'vitest';
import { createI18n, DEFAULT_LANGUAGE, resources } from './index';

function keysOf(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object'
      ? keysOf(v as Record<string, unknown>, `${prefix}${k}.`)
      : [`${prefix}${k}`],
  );
}

describe('i18n', () => {
  it('defaults to French', async () => {
    const i18n = await createI18n();
    expect(DEFAULT_LANGUAGE).toBe('fr');
    expect(i18n.t('tabs.book')).toBe('Réserver');
  });

  it('translates to English', async () => {
    const i18n = await createI18n('en');
    expect(i18n.t('tabs.book')).toBe('Book');
  });

  it('has the same keys in every catalog', () => {
    expect(keysOf(resources.en.translation).sort()).toEqual(
      keysOf(resources.fr.translation).sort(),
    );
  });
});
