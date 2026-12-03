import { expect, test as base } from '@playwright/test';

/**
 * Every browser test also checks the Content-Security-Policy: any violation the
 * browser reports (a blocked script, style or request) fails the test, so a change
 * that the policy would break in production is caught here.
 */
export const test = base.extend<{ cspViolations: string[] }>({
  cspViolations: [
    async ({ page }, use) => {
      const violations: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error' && message.text().includes('Content Security Policy')) {
          violations.push(message.text());
        }
      });
      await use(violations);
      expect(violations, 'Content-Security-Policy violations').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
