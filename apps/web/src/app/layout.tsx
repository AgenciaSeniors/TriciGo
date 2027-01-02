import type { Metadata } from 'next';
import { inter, interLatinExt } from './webFonts';
import './globals.css';
import './public-pages.css';
import { I18nProvider } from './providers';
import { WebHeader } from './web-header';
import { WebFooter } from './web-footer';
import { JsonLd } from '../components/JsonLd';
import { siteJsonLd } from '../lib/siteJsonLd';
import { siteMetadata } from '../lib/siteMetadata';
import { THEME_SCRIPT } from '../lib/themeScript';
import { DemoBanner } from '../components/DemoBanner';
import { SiteTop } from '../components/SiteTop';
import { WebOfflineBanner } from '../components/WebOfflineBanner';
import { ActiveRideBanner } from '../components/ActiveRideBanner';
import { CookieConsent } from '../components/CookieConsent';
import { ChatOutbox } from '@/components/ChatOutbox';
import { MarketingConsentPrompt } from '../components/MarketingConsentPrompt';

// What every page inherits; no canonical or og:url, see lib/siteMetadata.ts (TG-16).
export const metadata: Metadata = siteMetadata;

// The site-wide JSON-LD blocks, linked by @id: see lib/siteJsonLd.ts (TG-16).

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // THEME_SCRIPT adds data-theme before React hydrates, so <html> never matches
    // the server's attributes; the suppression covers this element only.
    <html lang="es" className={`${inter.variable} ${interLatinExt.variable}`} suppressHydrationWarning>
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
          <SiteTop>
            <WebOfflineBanner />
            <WebHeader />
          </SiteTop>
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
          {/* Chat messages written without a connection go out from any page. */}
          <ChatOutbox />
          {/* The one-time question about news by e-mail (TG-18), after the cookie banner. */}
          <MarketingConsentPrompt />
        </I18nProvider>
      </body>
    </html>
  );
}
