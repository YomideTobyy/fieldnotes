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

// No usage data for Vercel either (Phase 10: private by default): Next.js
// reads this after loading this file. The Docker image sets it as well.
process.env.NEXT_TELEMETRY_DISABLED ??= '1';

const config: NextConfig = {
  reactStrictMode: true,
  // The Docker image (Dockerfile) sets NEXT_OUTPUT_STANDALONE=1: Next.js then
  // copies only the files the server needs into .next/standalone. Locally and
  // in tests the normal output is used (next start).
  ...(process.env.NEXT_OUTPUT_STANDALONE === '1' ? { output: 'standalone' as const } : {}),
  // Don't advertise the framework in every response.
  poweredByHeader: false,
  // Saving a transcript sends up to 900 KB of text (MAX_TRANSCRIPT_BYTES) to
  // a server action; the default limit (1 MB) leaves too little room around it.
  experimental: { serverActions: { bodySizeLimit: '2mb' } },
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
