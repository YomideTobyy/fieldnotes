import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { memoryStore, type KeyValueStore } from './storage';

/**
 * The phone's secure store: iOS Keychain / Android Keystore, encrypted by the
 * operating system and readable only by this app. Kept off iCloud/Google
 * backups ("this device only"), so tokens never leave the phone.
 *
 * The web build (used for automated tests) has no secure store: it keeps the
 * session in memory only, so reloading the page signs out.
 */
export function deviceStore(): KeyValueStore {
  if (Platform.OS === 'web') return memoryStore();
  const options: SecureStore.SecureStoreOptions = {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  };
  return {
    get: (key) => SecureStore.getItemAsync(key, options),
    set: (key, value) => SecureStore.setItemAsync(key, value, options),
    remove: (key) => SecureStore.deleteItemAsync(key, options),
  };
}
