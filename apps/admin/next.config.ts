import path from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Self-contained server output for the Docker image (design decision 25).
  output: 'standalone',
  // Trace from the monorepo root so workspace packages are included in the standalone output.
  outputFileTracingRoot: path.join(import.meta.dirname, '../../'),
  // The shared workspace package ships TypeScript sources.
  transpilePackages: ['@dartclub/shared'],
  poweredByHeader: false,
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

export default nextConfig;
