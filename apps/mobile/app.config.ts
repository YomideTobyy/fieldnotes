import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

// Adds to app.json what can only be known when Expo starts, from the
// repository's .env (the same file the API uses), so the app can pre-fill the
// server address (see src/config/server-address.ts):
// - EXPO_PUBLIC_API_URL: the API's address, if set (e.g. http://192.168.1.20:3001);
// - API_PORT: the API's port, used with this computer's address otherwise.
//
// Only these two are passed on. Everything in `extra` ends up inside the app,
// so no other .env value (passwords, keys) may be copied here.

const rootEnv = resolve(__dirname, '../../.env');
if (existsSync(rootEnv)) {
  process.loadEnvFile(rootEnv);
}

const apiUrl = process.env.EXPO_PUBLIC_API_URL?.trim();

// A release for real fieldwork (eas.json profiles "production" and
// "apk-production" set FIELDNOTES_BUILD=production): the server address must be
// https://, and Android refuses plain-HTTP traffic, so passwords and recordings
// can only travel encrypted. Development builds keep plain HTTP for the home
// Wi-Fi (a laptop has no certificate).
const release = process.env.FIELDNOTES_BUILD === 'production';
if (release && !apiUrl?.startsWith('https://')) {
  throw new Error('A production build needs EXPO_PUBLIC_API_URL=https://... (set in eas.json).');
}

/** app.json's plugins, with plain HTTP switched off for a release. */
function plugins(list: ExpoConfig['plugins']): ExpoConfig['plugins'] {
  if (!release) return list;
  return (list ?? []).map((plugin) =>
    Array.isArray(plugin) && plugin[0] === 'expo-build-properties'
      ? ['expo-build-properties', { ...plugin[1], android: { ...plugin[1]?.android, usesCleartextTraffic: false } }]
      : plugin,
  );
}

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: config.name ?? 'FieldNotes',
  slug: config.slug ?? 'fieldnotes',
  plugins: plugins(config.plugins),
  extra: {
    ...config.extra,
    apiPort: Number(process.env.API_PORT) || 3000,
    // Left out when not set. (Not null: Expo turns a null here into {} on the
    // phone, which once crashed the sign-in screen.)
    ...(apiUrl ? { apiUrl } : {}),
  },
});
