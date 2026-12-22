import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider, useSessionState } from '../src/auth/session-context';
import { DatabaseProvider, FormsProvider } from '../src/forms/forms-context';
import { InterviewsProvider } from '../src/interviews/interviews-context';
import { PreferencesProvider } from '../src/preferences/preferences-context';
import { useIsDark, usePalette } from '../src/ui/theme';

/** The clock and battery at the top: light on a dark screen, dark on a light one. */
function PhoneStatusBar() {
  return <StatusBar style={useIsDark() ? 'light' : 'dark'} />;
}

// The launch screen (the mark on green, app.json "expo-splash-screen") stays
// until the app knows whether someone is signed in, then fades into the first
// screen: no spinner and no second logo in between.
SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ duration: 300, fade: true });
// Never keep the launch screen longer than this, whatever happens: counted from
// here (not from a component, which a slow or failed database setup would keep
// from ever being drawn).
const LAUNCH_LIMIT_MS = 5000;
setTimeout(() => SplashScreen.hide(), LAUNCH_LIMIT_MS);

/**
 * Hides the launch screen when the first real screen can be drawn, and paints
 * the window behind the screens in the app's own background (light or dark),
 * so no white shows during the fade or between screens.
 */
function Launch() {
  const ready = useSessionState().status !== 'loading';
  const background = usePalette().bg;
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(background).catch(() => {});
  }, [background]);
  useEffect(() => {
    if (ready) SplashScreen.hide();
  }, [ready]);
  return null;
}

/** The screens, on the app's own background (also in the moment before a screen is drawn). */
function Screens() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: usePalette().bg } }} />;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <PreferencesProvider>
          <DatabaseProvider>
            <FormsProvider>
              <InterviewsProvider>
                <PhoneStatusBar />
                <Launch />
                <Screens />
              </InterviewsProvider>
            </FormsProvider>
          </DatabaseProvider>
        </PreferencesProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
