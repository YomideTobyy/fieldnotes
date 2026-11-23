import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';

// Next.js runs from apps/web; the repository root is two levels up.
const repoRoot = resolve(process.cwd(), '../..');

// The settings live in the repository's .env (shared with the API and the
// worker). Values already set in the environment win.
const rootEnv = resolve(repoRoot, '.env');
if (existsSync(rootEnv)) {
  process.loadEnvFile(rootEnv);
}

const config: NextConfig = {
  reactStrictMode: true,
  // Don't advertise the framework in every response.
  poweredByHeader: false,
  // A monorepo: modules (e.g. @fieldnotes/shared) resolve from the root.
  turbopack: { root: repoRoot },
  outputFileTracingRoot: repoRoot,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          // No other site may show the dashboard inside a frame (clickjacking).
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          // Browsers must not guess content types.
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          // Don't leak dashboard addresses to other sites.
          { key: 'Referrer-Policy', value: 'same-origin' },
        ],
      },
    ];
  },
};

export default config;
