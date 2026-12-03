import * as Sentry from '@sentry/nextjs';
import { serverErrorTrackingOptions } from './lib/observability';

// Runs once when the server starts (Node.js and edge runtimes).
export function register(): void {
  Sentry.init(serverErrorTrackingOptions());
}

// Reports errors thrown while rendering server components, route handlers and actions.
export const onRequestError = Sentry.captureRequestError;
