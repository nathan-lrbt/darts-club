/**
 * Staging only: fails on purpose so the error reaches Sentry's dartclub-admin project,
 * redacted (task 1.13). Needs a staff session (proxy); answers 404 anywhere else.
 */
export function GET(): Response {
  if (process.env.APP_ENV !== 'staging') return new Response(null, { status: 404 });
  throw new Error('Sentry test error from the back-office (test@example.test)');
}
