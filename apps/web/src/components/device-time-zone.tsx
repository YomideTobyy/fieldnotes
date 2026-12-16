'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { DEVICE_TIME_ZONE_COOKIE } from '../i18n/device-time-zone';

/**
 * Tells the server which time zone this browser is in, for "the time zone of
 * this device" in Preferences. The first visit shows UTC for a moment, then
 * refreshes once.
 */
export function DeviceTimeZone() {
  const router = useRouter();
  useEffect(() => {
    const zone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
    const known = document.cookie.split('; ').some((c) => c === `${DEVICE_TIME_ZONE_COOKIE}=${zone}`);
    if (known) return;
    document.cookie = `${DEVICE_TIME_ZONE_COOKIE}=${zone}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  }, [router]);
  return null;
}
