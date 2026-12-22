import type { MetadataRoute } from 'next';

// /manifest.webmanifest: the name and icons used when someone adds the
// dashboard to a phone's home screen. Icons are made by `pnpm brand:build`.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'FieldNotes',
    short_name: 'FieldNotes',
    start_url: '/',
    display: 'standalone',
    background_color: '#14532D',
    theme_color: '#14532D',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
