import { DEFAULT_PREFERENCES, usableTimeZone, type DateStyle, type Preferences } from '@fieldnotes/shared';
import { makeT, type Key, type T } from './translate';

// `t('sync.sendNow')` gives the text in the chosen language, anywhere in the
// app (also outside the screens, e.g. for a message about sending). The
// choice is the person's (src/preferences); every screen is drawn again when
// it changes, because the styles they all use depend on it too.

/** The phone's own time zone, e.g. "Africa/Johannesburg". */
export function deviceTimeZone(): string {
  try {
    return usableTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return 'UTC';
  }
}

export const styleOf = (preferences: Preferences): DateStyle => ({
  language: preferences.language,
  dateFormat: preferences.dateFormat,
  timeZone: preferences.timeZone ? usableTimeZone(preferences.timeZone) : deviceTimeZone(),
});

let current: T = makeT(styleOf(DEFAULT_PREFERENCES));

/** Switches the language, time zone and date format for the whole app. */
export function applyStyle(preferences: Preferences): void {
  current = makeT(styleOf(preferences));
}

export const t: T = Object.assign((key: Key, params?: Parameters<T>[1]) => current(key, params), {
  when: (iso: string) => current.when(iso),
  day: (date: string) => current.day(date),
});
