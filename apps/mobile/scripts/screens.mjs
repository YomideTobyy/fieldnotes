// Pictures of every screen (light, dark, extra large text), from the web build:
//   pnpm --filter @fieldnotes/mobile screens
// They go to apps/mobile/test-results/screens. No server or data is needed.
import { spawn, spawnSync } from 'node:child_process';

const port = '8095';
const server = spawn(process.execPath, ['scripts/serve-web.mjs', port], { stdio: 'ignore' });
try {
  const { status } = spawnSync('npx', ['playwright', 'test', 'screens'], {
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, E2E_MOBILE_URL: `http://127.0.0.1:${port}` },
  });
  process.exitCode = status ?? 1;
} finally {
  server.kill();
}
