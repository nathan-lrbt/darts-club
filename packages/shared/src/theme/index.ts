/**
 * Design tokens for the 1205 DART CLUB visual identity:
 * black, bottle green and gold, in a "British sports club / Geneva chic" spirit.
 * Values are placeholders until the final brand charter is delivered.
 */
export const colors = {
  black: '#0B0B0C',
  ink: '#16181A',
  bottleGreen: '#0F3D2E',
  bottleGreenLight: '#1C5A45',
  gold: '#C9A24A',
  goldLight: '#E2C57F',
  cream: '#F4EEDF',
  burgundy: '#6B1E2B',
  white: '#FFFFFF',
  danger: '#C0392B',
  success: '#2E8B57',
} as const;

export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32, xxl: 48 } as const;

export const radii = { sm: 4, md: 8, lg: 16, pill: 999 } as const;

export const typography = {
  family: { heading: 'serif', body: 'System' },
  size: { xs: 12, sm: 14, md: 16, lg: 20, xl: 28, xxl: 40 },
} as const;

export const theme = { colors, spacing, radii, typography } as const;
export type Theme = typeof theme;
