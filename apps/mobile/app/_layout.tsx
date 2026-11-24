import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider } from '../src/auth/session-context';
import { DatabaseProvider, FormsProvider } from '../src/forms/forms-context';
import { InterviewsProvider } from '../src/interviews/interviews-context';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <DatabaseProvider>
          <FormsProvider>
            <InterviewsProvider>
              <StatusBar style="auto" />
              <Stack screenOptions={{ headerShown: false }} />
            </InterviewsProvider>
          </FormsProvider>
        </DatabaseProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
