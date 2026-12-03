import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import HomePage from './page';

describe('HomePage', () => {
  it('shows the club name and the back-office label', () => {
    render(<HomePage />);
    expect(screen.getByRole('heading', { level: 1, name: '1205 DART CLUB' })).toBeDefined();
    expect(screen.getByText('Back-office')).toBeDefined();
  });
});
