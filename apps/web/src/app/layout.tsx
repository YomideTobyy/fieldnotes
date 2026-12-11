import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

// Every page is made on request, never in advance at build time: pages show
// the signed-in person's data, and the settings (Redis, the API's address)
// only exist on the server, not while the Docker image is being built.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'FieldNotes',
  description: 'Manage forms, submissions and users of FieldNotes.',
  // A work tool, not a public site: keep it out of search engines.
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
