import path from 'node:path';
import { withSentryConfig } from '@sentry/nextjs/config';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Self-contained server output for the Docker image (design decision 25).
  output: 'standalone',
  // Public, inlined into the browser bundle: the release (git SHA) for error reports.
  env: { NEXT_PUBLIC_APP_VERSION: process.env.APP_VERSION ?? 'dev' },
  // Trace from the monorepo root so workspace packages are included in the standalone output.
  outputFileTracingRoot: path.join(import.meta.dirname, '../../'),
  // The shared workspace package ships TypeScript sources.
  transpilePackages: ['@dartclub/shared'],
  poweredByHeader: false,
  // Development only: extra hostnames allowed to load dev scripts, e.g. the laptop's
  // network address for a tablet on the same Wi-Fi. Set in .env.local, never committed.
  allowedDevOrigins: (process.env.ADMIN_DEV_ORIGINS ?? '')
    .split(',')
    .map((host) => host.trim())
    .filter(Boolean),
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

// Source maps are uploaded only when SENTRY_AUTH_TOKEN is set (CI); otherwise the
// build is unchanged. The token is a secret and lives only in CI secrets.
export default withSentryConfig(nextConfig, {
  org: 'darts-club',
  project: 'dartclub-admin',
  sentryUrl: 'https://de.sentry.io/',
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  telemetry: false,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN, deleteSourcemapsAfterUpload: true },
});
