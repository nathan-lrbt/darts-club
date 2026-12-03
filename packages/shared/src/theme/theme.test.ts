import { describe, expect, it } from 'vitest';
import { theme } from './index';

describe('theme', () => {
  it('exposes the brand colours as hex values', () => {
    for (const value of Object.values(theme.colors)) {
      expect(value).toMatch(/^#[0-9A-F]{6}$/i);
    }
  });
});
