import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { DeviceTimeZone } from '../components/device-time-zone';
import { I18nProvider } from '../i18n/client';
import { getPreferences, getStyle, getT } from '../i18n/server';
import './globals.css';

// Every page is made on request, never in advance at build time: pages show
// the signed-in person's data, and the settings (Redis, the API's address)
// only exist on the server, not while the Docker image is being built.
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: 'FieldNotes',
    description: t('common.siteDescription'),
    // A work tool, not a public site: keep it out of search engines.
    robots: { index: false, follow: false },
  };
}

/** The language, theme and text size come from the signed-in person's preferences. */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const [preferences, style] = await Promise.all([getPreferences(), getStyle()]);
  return (
    <html lang={style.language} data-theme={preferences.theme} data-text-size={preferences.textSize}>
      <body>
        <I18nProvider {...style}>{children}</I18nProvider>
        <DeviceTimeZone />
      </body>
    </html>
  );
}
