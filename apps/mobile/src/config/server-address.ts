// The server address pre-filled on the sign-in screen.
//
// 1. EXPO_PUBLIC_API_URL, if the app was built with one (e.g. a real server).
// 2. While developing with Expo: the computer running Expo, which is also
//    where the API runs. Expo already knows its address (it's in the QR
//    code): hostUri, e.g. "192.168.1.20:8081". The API port replaces Expo's.
// 3. Otherwise empty: the field worker types it.

//
// The inputs come from the build and from Expo at runtime, so they are
// checked, not trusted: anything that isn't text is ignored. This runs while
// the sign-in screen loads, so a throw here would crash the whole app.
export function defaultServerAddress(input: {
  explicitUrl?: unknown;
  /** Constants.expoConfig.hostUri: "host:port" of Expo's server; only set during development. */
  hostUri?: unknown;
  apiPort?: unknown;
}): string {
  const explicit = typeof input.explicitUrl === 'string' ? input.explicitUrl.trim() : '';
  if (explicit) return explicit;

  const port = Number(input.apiPort);
  if (typeof input.hostUri !== 'string' || !input.hostUri || !Number.isInteger(port) || port < 1 || port > 65535) {
    return '';
  }
  const host = hostOf(input.hostUri);
  // Through Expo's tunnel (`expo start --tunnel`) the address is a public
  // relay for the app's code only: the API isn't reachable there.
  if (!host || host.endsWith('.exp.direct')) return '';
  return `${host.includes(':') ? `[${host}]` : host}:${port}`;
}

/** "192.168.1.5:8081" -> "192.168.1.5"; "[fe80::1]:8081" -> "fe80::1". */
function hostOf(hostUri: string): string | null {
  const text = hostUri.replace(/^[a-z]+:\/\//i, '').split('/')[0] ?? '';
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(text);
  if (bracketed) return bracketed[1]!;
  const host = text.replace(/:\d+$/, '');
  return /^[A-Za-z0-9.-]+$/.test(host) ? host : null;
}
