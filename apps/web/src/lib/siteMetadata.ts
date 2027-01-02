import type { Metadata } from 'next';

/** What every share card of the site carries. */
const SITE_OPEN_GRAPH = { type: 'website', locale: 'es', siteName: 'TriciGo' } as const;

/**
 * The site's share card, drawn by app/opengraph-image.tsx. Keep alt, size and
 * type equal to that file's exports (src/__tests__/shareMetadata.test.ts checks).
 * Next serves it at /opengraph-image; on its own it adds a hash to the URL.
 */
export const SITE_SHARE_IMAGE = {
  url: '/opengraph-image',
  width: 1200,
  height: 630,
  alt: 'TriciGo: muévete por Cuba',
  type: 'image/png',
} as const;

/** What the root layout adds to a page's title. */
export const TITLE_TEMPLATE = '%s | TriciGo';

export const RECHARGE_PAGE = {
  title: 'Recargar desde el exterior para viajes en Cuba',
  description:
    'Recarga la billetera TriciGo de un familiar en Cuba desde el exterior. Verifica su teléfono y su nombre. El saldo sirve para pagar viajes y no crea una reserva.',
  url: 'https://tricigo.com/recargar',
} as const;

/** For pages that only make sense with a session, a code or a token in the URL. */
export const NO_INDEX = { index: false, follow: false } as const;

/**
 * Metadata of a page that stays out of search engines (TG-127). Those pages
 * are client components, so it goes in their layout.tsx. The title is an
 * object because a plain string ends the root template for the pages below:
 * /wallet/receipts would lose its "| TriciGo". next.config.ts sends the same
 * noindex as a header.
 */
export function privatePageMetadata(title: string): Metadata {
  return { title: { default: title, template: TITLE_TEMPLATE }, robots: NO_INDEX };
}

export interface PageShare {
  title: string;
  description: string;
  /** og:url. Leave it out to let the share card use the address that was shared. */
  url?: string;
}

/**
 * openGraph and twitter for a page or layout with its own share title (TG-16, gap 5).
 *
 * A page's openGraph replaces the root layout's whole, it is not merged:
 * siteName, type and locale were lost. Set in a page.tsx it also lost the site
 * image, because Next adds app/opengraph-image.tsx only at the root layer, so
 * /conductores, /empresas and /transporte were shared with no picture. And no
 * page set twitter, so X showed the home page's title for all of them.
 */
export function pageShareMetadata({ title, description, url }: PageShare): Required<
  Pick<Metadata, 'openGraph' | 'twitter'>
> {
  return {
    openGraph: {
      ...SITE_OPEN_GRAPH,
      title,
      description,
      ...(url ? { url } : {}),
      images: [SITE_SHARE_IMAGE],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [{ url: SITE_SHARE_IMAGE.url, alt: SITE_SHARE_IMAGE.alt }],
    },
  };
}

/**
 * The Google Search Console ownership tag (TG-16), from the build's
 * NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION. The code comes from Search Console:
 * add the property https://tricigo.com, choose "Etiqueta HTML" and copy the
 * `content` value. It is not a secret: Google reads it in every page's HTML.
 * The production build gets it from the GitHub Actions variable of the same
 * name (deploy-web.yml); without it the site has no tag.
 */
export function siteVerification(code: string | undefined): Pick<Metadata, 'verification'> {
  const google = code?.trim();
  return google ? { verification: { google } } : {};
}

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
    default: 'TriciGo: pide tu viaje en triciclo, moto o auto',
    template: TITLE_TEMPLATE,
  },
  description:
    'Pide un viaje con TriciGo. Triciclos, motos y autos, con el precio antes de viajar. Pago con saldo digital o efectivo. Descarga gratis.',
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
    ...SITE_OPEN_GRAPH,
    title: 'TriciGo: pide tu viaje',
    description:
      'Solicita un viaje con TriciGo. Triciclos, motos y autos con el estimado antes de confirmar.',
    // og:image is provided by the file-based app/opengraph-image.tsx (dynamic,
    // uses the real wordmark logo). No explicit `images` here so it isn't
    // overridden by the old static /og-image.png.
  },
  twitter: {
    card: 'summary_large_image',
    title: 'TriciGo: pide tu viaje',
    description:
      'Solicita un viaje con TriciGo y ve el estimado antes de confirmar.',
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
  ...siteVerification(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION),
};
