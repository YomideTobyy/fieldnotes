import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

// Adds to app.json what can only be known when Expo starts: the API's port,
// from API_PORT in the repository's .env (the same setting the API uses), so
// the app can pre-fill the server address (see src/config/server-address.ts).
//
// Only the port is passed on. Everything in `extra` ends up inside the app,
// so no other .env value (passwords, keys) may be copied here.

const rootEnv = resolve(__dirname, '../../.env');
if (existsSync(rootEnv)) {
  process.loadEnvFile(rootEnv);
}

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: config.name ?? 'FieldNotes',
  slug: config.slug ?? 'fieldnotes',
  extra: {
    ...config.extra,
    apiPort: Number(process.env.API_PORT) || 3000,
  },
});
