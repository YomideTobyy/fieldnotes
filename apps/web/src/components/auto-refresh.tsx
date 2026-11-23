'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * While something is still being built in the background (an export, an
 * analysis), reloads the page's data every few seconds, so its status
 * updates by itself. Renders nothing; stops as soon as `active` is false.
 */
export function AutoRefresh({ active, everyMs = 3000 }: { active: boolean; everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => router.refresh(), everyMs);
    return () => clearInterval(timer);
  }, [active, everyMs, router]);
  return null;
}
