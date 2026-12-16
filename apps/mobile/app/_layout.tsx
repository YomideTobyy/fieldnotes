import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider } from '../src/auth/session-context';
import { DatabaseProvider, FormsProvider } from '../src/forms/forms-context';
import { InterviewsProvider } from '../src/interviews/interviews-context';
import { PreferencesProvider } from '../src/preferences/preferences-context';
import { useIsDark } from '../src/ui/theme';

/** The clock and battery at the top: light on a dark screen, dark on a light one. */
function PhoneStatusBar() {
  return <StatusBar style={useIsDark() ? 'light' : 'dark'} />;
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
                <Stack screenOptions={{ headerShown: false }} />
              </InterviewsProvider>
            </FormsProvider>
          </DatabaseProvider>
        </PreferencesProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
