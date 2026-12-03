import * as Sentry from '@sentry/nextjs';
import { clientErrorTrackingOptions } from './lib/observability';

Sentry.init(clientErrorTrackingOptions(window.location.hostname));

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
