import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider } from '../src/auth/session-context';
import { DatabaseProvider, FormsProvider } from '../src/forms/forms-context';
import { InterviewsProvider } from '../src/interviews/interviews-context';
import { PreferencesProvider } from '../src/preferences/preferences-context';
import { useIsDark, usePalette } from '../src/ui/theme';

/** The clock and battery at the top: light on a dark screen, dark on a light one. */
function PhoneStatusBar() {
  return <StatusBar style={useIsDark() ? 'light' : 'dark'} />;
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
                <Screens />
              </InterviewsProvider>
            </FormsProvider>
          </DatabaseProvider>
        </PreferencesProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
