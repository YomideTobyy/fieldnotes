import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider } from '../src/auth/session-context';
import { DatabaseProvider, FormsProvider } from '../src/forms/forms-context';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <DatabaseProvider>
          <FormsProvider>
            <StatusBar style="auto" />
            <Stack screenOptions={{ headerShown: false }} />
          </FormsProvider>
        </DatabaseProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
