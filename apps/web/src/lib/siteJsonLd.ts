// ============================================================
// Structured data (JSON-LD) of the web, TG-16.
//
// Every block names the same Organization by `@id`, so Google reads one
// entity instead of four unrelated ones. The passenger app is declared for
// both stores.
//
// No LocalBusiness block (TG-16, 2026-12-05). Its only address was the
// company's registered office in Brașov, Romania: a LocalBusiness says "this is
// where customers find us", and for a service that runs in Cuba that told
// Google the wrong place. The Organization keeps the legal address (it is the
// operator's) and says where the service runs with areaServed. Rendered by app/layout.tsx (site-wide blocks), the blog post
// page (Article) and /empresas (Service).
// ============================================================

export const SITE = 'https://tricigo.com';
export const ORGANIZATION_ID = `${SITE}/#organization`;
export const WEBSITE_ID = `${SITE}/#website`;

export const PLAY_STORE_CLIENT = 'https://play.google.com/store/apps/details?id=app.tricigo.client';
export const APP_STORE_CLIENT = 'https://apps.apple.com/app/id6785157005';

const ADDRESS = {
  '@type': 'PostalAddress',
  streetAddress: 'Str. Lungă nr. 149, Ap. P3',
  addressLocality: 'Brașov',
  addressCountry: 'RO',
} as const;

/** A reference to the Organization below, for `publisher`, `provider` and the like. */
export const organizationRef = { '@id': ORGANIZATION_ID } as const;

export const organizationJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  '@id': ORGANIZATION_ID,
  name: 'TriciGo',
  legalName: 'MACH DIGITAL TECH S.R.L.',
  url: SITE,
  logo: `${SITE}/logo-wordmark.png`,
  // Official brand profiles: strengthens entity recognition / knowledge panel.
  // No Instagram or Facebook (TG-135): the account tricigo_app does not exist
  // and the Facebook page is abandoned.
  sameAs: [PLAY_STORE_CLIENT, APP_STORE_CLIENT],
  description: 'Plataforma de transporte urbano. Solicita triciclos, motos y autos de forma rápida y segura.',
  taxID: '54552055',
  address: ADDRESS,
  areaServed: { '@type': 'Country', name: 'Cuba' },
  contactPoint: {
    '@type': 'ContactPoint',
    email: 'soporte@tricigo.com',
    contactType: 'customer service',
    availableLanguage: ['Spanish', 'English'],
  },
};

// WebSite schema: lets Google show the brand name in results and declares a
// sitewide search target (the blog supports ?q=).
export const webSiteJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  '@id': WEBSITE_ID,
  name: 'TriciGo',
  url: SITE,
  inLanguage: 'es',
  publisher: organizationRef,
  potentialAction: {
    '@type': 'SearchAction',
    target: { '@type': 'EntryPoint', urlTemplate: `${SITE}/blog?q={search_term_string}` },
    'query-input': 'required name=search_term_string',
  },
};

const APP_DESCRIPTION =
  'Pide triciclos, motos y autos con TriciGo. Mira el precio antes de viajar, en las ciudades donde estamos.';

// MobileApplication schema, one per store. No aggregateRating: omitted on
// purpose rather than faked.
export const appJsonLd = [
  {
    '@context': 'https://schema.org',
    '@type': 'MobileApplication',
    '@id': `${SITE}/#app-android`,
    name: 'TriciGo',
    operatingSystem: 'ANDROID',
    applicationCategory: 'TravelApplication',
    url: PLAY_STORE_CLIENT,
    installUrl: PLAY_STORE_CLIENT,
    downloadUrl: PLAY_STORE_CLIENT,
    description: APP_DESCRIPTION,
    publisher: organizationRef,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'CUP' },
  },
  {
    '@context': 'https://schema.org',
    '@type': 'MobileApplication',
    '@id': `${SITE}/#app-ios`,
    name: 'TriciGo',
    operatingSystem: 'IOS',
    applicationCategory: 'TravelApplication',
    url: APP_STORE_CLIENT,
    installUrl: APP_STORE_CLIENT,
    downloadUrl: APP_STORE_CLIENT,
    description: APP_DESCRIPTION,
    publisher: organizationRef,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'CUP' },
  },
];

/** The blocks app/layout.tsx puts on every page. */
export const siteJsonLd = [organizationJsonLd, webSiteJsonLd, ...appJsonLd];

/**
 * The image of a blog post's Article: its cover, or the OG image the post
 * route generates (blog/[slug]/opengraph-image.tsx) when it has none. Google
 * does not show an Article without an image as a rich result.
 */
export function articleImages(post: { slug: string; cover_image_url?: string | null }): string[] {
  return [post.cover_image_url || `${SITE}/blog/${post.slug}/opengraph-image`];
}

/** The Article's author and publisher: the Organization, with what Google asks of a publisher. */
export const articlePublisher = {
  '@type': 'Organization',
  '@id': ORGANIZATION_ID,
  name: 'TriciGo',
  url: SITE,
  logo: { '@type': 'ImageObject', url: `${SITE}/logo-wordmark.png` },
};

export const corporateServiceJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  '@id': `${SITE}/empresas#service`,
  name: 'TriciGo Empresas',
  serviceType: 'Movilidad corporativa',
  url: `${SITE}/empresas`,
  description:
    'Cuenta corporativa para empresas: recarga, control de presupuesto, flotas exclusivas, reportes por empleado y facturas mensuales.',
  provider: organizationRef,
};
