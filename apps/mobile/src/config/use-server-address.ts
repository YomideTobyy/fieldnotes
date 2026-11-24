import Constants from 'expo-constants';
import { useEffect, useRef, useState } from 'react';
import { useSession } from '../auth/session-context';
import { defaultServerAddress } from './server-address';

/**
 * Pre-filled from the build: EXPO_PUBLIC_API_URL (built in, or from the
 * repository's .env through app.config.ts), or while developing, the computer
 * running Expo with the API's port.
 */
function fromBuild(): string {
  try {
    return defaultServerAddress({
      explicitUrl: process.env.EXPO_PUBLIC_API_URL || Constants.expoConfig?.extra?.apiUrl,
      hostUri: Constants.expoConfig?.hostUri,
      apiPort: Constants.expoConfig?.extra?.apiPort,
    });
  } catch {
    // A convenience only: never let it stop the app from opening.
    return '';
  }
}

const FROM_BUILD = fromBuild();

/**
 * The server address box's value: the address from the build if there is one
 * (while developing it follows the computer's current address). Otherwise,
 * e.g. in an installed app, the address this phone used last time, so it is
 * typed only once.
 */
export function useServerAddress(): [string, (value: string) => void] {
  const session = useSession();
  const [server, setServer] = useState(FROM_BUILD);
  const typed = useRef(false);

  useEffect(() => {
    if (FROM_BUILD) return;
    void session.lastServer().then((last) => {
      if (last && !typed.current) setServer(last);
    });
  }, [session]);

  return [
    server,
    (value: string) => {
      typed.current = true;
      setServer(value);
    },
  ];
}
