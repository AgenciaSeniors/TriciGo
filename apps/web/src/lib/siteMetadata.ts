import type { Metadata } from 'next';

/**
 * Metadata of the root layout: what every page inherits unless it sets its own.
 * It lives here, not in app/layout.tsx, so a test can import it without the
 * layout's fonts and components (src/__tests__/canonical.test.ts).
 *
 * No canonical and no og:url here (TG-16, gap 1). Next copies the root's
 * alternates and openGraph into any page that does not set them, so a
 * site-wide https://tricigo.com made /terms, /support, /book, /recargar and the
 * code links declare themselves duplicates of the home page. Each page that
 * wants a canonical declares its own URL; the home's is in app/page.tsx.
 */
export const siteMetadata: Metadata = {
  title: {
    default: 'TriciGo — Pide tu viaje | Triciclos, motos y autos',
    template: '%s | TriciGo',
  },
  description:
    'Pide un viaje con TriciGo. Triciclos, motos y autos disponibles 24/7. Pago con saldo digital o efectivo. Descarga gratis.',
  keywords: ['taxi app', 'transporte', 'triciclo taxi', 'pedir taxi', 'TriciGo', 'ride hailing', 'pedicab', 'movilidad urbana'],
  manifest: '/manifest.json',
  icons: {
    icon: [
      { url: '/favicon.png', type: 'image/png', sizes: '32x32' },
      { url: '/icon-192.png', type: 'image/png', sizes: '192x192' },
    ],
    apple: '/apple-touch-icon.png',
  },
  openGraph: {
    type: 'website',
    locale: 'es',
    siteName: 'TriciGo',
    title: 'TriciGo — Pide tu viaje',
    description:
      'Solicita un viaje con TriciGo. Triciclos, motos y autos al mejor precio.',
    // og:image is provided by the file-based app/opengraph-image.tsx (dynamic,
    // uses the real wordmark logo). No explicit `images` here so it isn't
    // overridden by the old static /og-image.png.
  },
  twitter: {
    card: 'summary_large_image',
    title: 'TriciGo — Pide tu viaje',
    description:
      'Solicita un viaje con TriciGo. Rápido, seguro y al mejor precio.',
    // twitter:image also comes from app/opengraph-image.tsx (Next reuses it for Twitter).
  },
  metadataBase: new URL('https://tricigo.com'),
  // No `alternates`: no canonical (see above) and no `languages` hreflang map.
  // There are no localized routes: every language is served from the same URL
  // (Spanish-first, <html lang="es">), so pointing es/en at the same URL was
  // misleading. Re-add real hreflang only when localized /en routes exist.
  //
  // Smart App Banner for iPhone Safari visitors (passenger app). App Store
  // search autocorrects "TriciGo" to "trivago" in the US, CA, GB and most of
  // Latin America, so a direct install path from the site matters.
  // /conductores overrides this with the driver app.
  itunes: { appId: '6785157005' },
};
