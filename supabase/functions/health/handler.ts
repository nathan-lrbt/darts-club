/**
 * health: liveness check of the Supabase side for the uptime monitor (task 15.7;
 * observability spec, design decision 24). The back-office has its own `/api/health`.
 *
 * GET (or HEAD) -> 200 { status: 'ok', version }    the database answered `select 1`
 *               -> 503 { status: 'error', version } it did not, or not within 5 seconds
 *
 * No authentication (the monitor has no account), and nothing else in the answer:
 * never an error message, a host name or a timing.
 */

export interface Deps {
  /** Runs `select 1` in the database; rejects when it cannot. */
  ping(signal: AbortSignal): Promise<void>;
  version: string;
  log(message: string, details?: Record<string, unknown>): void;
  /** Sends an unexpected error to error tracking (redacted; no-op without a DSN). */
  reportError(error: unknown): void;
}

export const PING_TIMEOUT_MS = 5000;

export function createHandler(deps: Deps, timeoutMs = PING_TIMEOUT_MS) {
  const answer = (status: 200 | 503, method: string) =>
    new Response(
      method === 'HEAD'
        ? null
        : JSON.stringify({ status: status === 200 ? 'ok' : 'error', version: deps.version }),
      {
        status,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      },
    );

  return async (req: Request): Promise<Response> => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      await deps.ping(controller.signal);
      return answer(200, req.method);
    } catch (error) {
      deps.log('health check failed', {
        error: controller.signal.aborted ? 'timeout' : String(error),
      });
      deps.reportError(
        controller.signal.aborted
          ? new Error('health check: database did not answer in time')
          : error,
      );
      return answer(503, req.method);
    } finally {
      clearTimeout(timer);
    }
  };
}
