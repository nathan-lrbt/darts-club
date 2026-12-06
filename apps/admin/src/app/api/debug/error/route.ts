import { connection } from 'next/server';

/**
 * Staging only: fails on purpose so the error reaches Sentry's dartclub-admin project,
 * redacted (task 1.13). Needs a staff session (proxy); answers 404 anywhere else.
 */
export async function GET(): Promise<Response> {
  // Read APP_ENV at request time: otherwise Next.js renders the route once at build
  // time, where APP_ENV is not set, and serves that 404 forever.
  await connection();
  if (process.env.APP_ENV !== 'staging') return new Response(null, { status: 404 });
  throw new Error('Sentry test error from the back-office (test@example.test)');
}
