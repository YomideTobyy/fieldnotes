import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

// Adds to app.json what can only be known when Expo starts, from the
// repository's .env (the same file the API uses), so the app can pre-fill the
// server address (see src/config/server-address.ts):
// - EXPO_PUBLIC_API_URL: the API's address, if set (e.g. http://192.168.18.3:3001);
// - API_PORT: the API's port, used with this computer's address otherwise.
//
// Only these two are passed on. Everything in `extra` ends up inside the app,
// so no other .env value (passwords, keys) may be copied here.

const rootEnv = resolve(__dirname, '../../.env');
if (existsSync(rootEnv)) {
  process.loadEnvFile(rootEnv);
}

const apiUrl = process.env.EXPO_PUBLIC_API_URL?.trim();

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: config.name ?? 'FieldNotes',
  slug: config.slug ?? 'fieldnotes',
  extra: {
    ...config.extra,
    apiPort: Number(process.env.API_PORT) || 3000,
    // Left out when not set. (Not null: Expo turns a null here into {} on the
    // phone, which once crashed the sign-in screen.)
    ...(apiUrl ? { apiUrl } : {}),
  },
});
