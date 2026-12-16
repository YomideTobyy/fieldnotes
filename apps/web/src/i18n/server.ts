import { DEFAULT_PREFERENCES, usableTimeZone, type DateStyle, type Preferences } from '@fieldnotes/shared';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { currentUser } from '../lib/server';
import { DEVICE_TIME_ZONE_COOKIE } from './device-time-zone';
import { makeT, type T } from './translate';

/** The signed-in person's preferences; the defaults for everyone else. Read once per request. */
export const getPreferences = cache(async (): Promise<Preferences> => (await currentUser())?.preferences ?? DEFAULT_PREFERENCES);

/** The time zone this browser told us (a cookie anyone can edit, so it is checked); UTC until it has. */
export const getDeviceTimeZone = cache(async (): Promise<string> => {
  const value = (await cookies()).get(DEVICE_TIME_ZONE_COOKIE)?.value ?? '';
  try {
    return usableTimeZone(decodeURIComponent(value));
  } catch {
    return 'UTC';
  }
});

/** How to show things to this person: their own time zone, else the one their browser told us, else UTC. */
export const getStyle = cache(async (): Promise<DateStyle> => {
  const { language, dateFormat, timeZone } = await getPreferences();
  return { language, dateFormat, timeZone: timeZone ? usableTimeZone(timeZone) : await getDeviceTimeZone() };
});

/** `t` for pages, layouts and server actions. (In the browser: useT.) */
export const getT = cache(async (): Promise<T> => makeT(await getStyle()));
