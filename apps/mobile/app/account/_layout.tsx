import { Redirect, Stack } from 'expo-router';
import { useSessionState } from '../../src/auth/session-context';

/** The account's own screens: only for who is signed in. */
export default function AccountLayout() {
  if (useSessionState().status === 'signed_out') return <Redirect href="/sign-in" />;
  return <Stack screenOptions={{ headerShown: false }} />;
}
