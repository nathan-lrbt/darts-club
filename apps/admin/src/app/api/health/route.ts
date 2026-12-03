/**
 * Liveness endpoint for the container healthcheck and the uptime monitor.
 * Returns only a status and the deployed version: never internal details.
 */
export function GET(): Response {
  return Response.json(
    { status: 'ok', version: process.env.APP_VERSION ?? 'dev' },
    { headers: { 'cache-control': 'no-store' } },
  );
}
