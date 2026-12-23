import type { Metadata } from 'next';
import { montserrat, montserratLatinExt } from './webFonts';
import './globals.css';
import { I18nProvider } from './providers';
import { WebHeader } from './web-header';
import { WebFooter } from './web-footer';
import { JsonLd } from '../components/JsonLd';
import { siteJsonLd } from '../lib/siteJsonLd';
import { siteMetadata } from '../lib/siteMetadata';
import { THEME_SCRIPT } from '../lib/themeScript';
import { DemoBanner } from '../components/DemoBanner';
import { WebOfflineBanner } from '../components/WebOfflineBanner';
import { ActiveRideBanner } from '../components/ActiveRideBanner';
import { CookieConsent } from '../components/CookieConsent';
import { MarketingConsentPrompt } from '../components/MarketingConsentPrompt';

// What every page inherits; no canonical or og:url, see lib/siteMetadata.ts (TG-16).
export const metadata: Metadata = siteMetadata;

// The site-wide JSON-LD blocks, linked by @id: see lib/siteJsonLd.ts (TG-16).

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // THEME_SCRIPT adds data-theme before React hydrates, so <html> never matches
    // the server's attributes; the suppression covers this element only.
    <html lang="es" className={`${montserrat.variable} ${montserratLatinExt.variable}`} suppressHydrationWarning>
      <head>
        {/* First: the theme is set before anything paints (TG-125, lib/themeScript.ts). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        {siteJsonLd.map((block) => (
          <JsonLd key={block['@id']} data={block} />
        ))}
      </head>
      <body className="font-sans antialiased">
        {/* Demo-mode banner — fixed at top, only renders when
            NEXT_PUBLIC_DEMO_MODE=true. Mirrors the mobile DemoBanner. */}
        <DemoBanner />
        <I18nProvider>
          {/* Reserve the live warning's actual height above the header. Let
              the mobile menu scroll within the remaining viewport space. */}
          <div
            style={{
              position: 'sticky',
              top: 0,
              zIndex: 50,
              display: 'grid',
              gridTemplateRows: 'auto minmax(0, 1fr)',
              maxHeight: '100dvh',
            }}
          >
            <WebOfflineBanner />
            <WebHeader />
          </div>
          {/* The rider's ride in progress, from any page: closing /track/<id>
              no longer loses it. Inside I18nProvider for useAuth and t(). */}
          <ActiveRideBanner />
          {/* No Suspense boundary here (TG-16): above every page it made each
              notFound() answer 200. The pages that read useSearchParams()
              have their own boundary in their segment's layout.tsx, and
              `next build` fails if one is missing. */}
          {children}
          <WebFooter />
          {/* The cookie banner; PostHog loads only after "Aceptar" (TG-16). */}
          <CookieConsent />
          {/* The one-time question about news by e-mail (TG-18), after the cookie banner. */}
          <MarketingConsentPrompt />
        </I18nProvider>
      </body>
    </html>
  );
}
