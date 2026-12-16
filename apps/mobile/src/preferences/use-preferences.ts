import { DEFAULT_PREFERENCES, type Preferences } from '@fieldnotes/shared';
import { createContext, useContext } from 'react';

// Apart from the provider, because the styles (src/ui/theme.ts) need only this.
export const PreferencesValue = createContext<Preferences>(DEFAULT_PREFERENCES);

/** The current preferences; the component is drawn again when they change. */
export const usePreferences = (): Preferences => useContext(PreferencesValue);
