import { defineConfig } from 'vitest/config';

// Root config: unit tests for repository scripts. Packages have their own configs.
export default defineConfig({
  test: {
    include: ['scripts/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['scripts/**/*.ts'],
      // check-db-test-coverage.ts is a thin CLI wrapper exercised against the database in CI.
      exclude: ['scripts/**/*.test.ts', 'scripts/check-db-test-coverage.ts'],
      reporter: ['text', 'json-summary', 'lcov'],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
