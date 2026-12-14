import type { Metadata } from 'next';
import localFont from 'next/font/local';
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

// Self-hosted Montserrat (variable font) instead of next/font/google. The
// deployed standalone build was NOT baking the Google fonts into .next/static,
// so the SSR server fetched fonts.gstatic.com at request time on every cold
// start — a big chunk of the GET / latency spikes (Sentry GET / regression, VPS
// investigation 2026-06-20). Bundling the woff2 removes that runtime external
// dependency entirely.
//
// Two files of one family, split like Google Fonts does (TG-135, V19): latin,
// preloaded, and latin-ext, which the browser downloads only for a page with
// those letters (the footer's «Brașov» and «Lungă» fell back to another font).
// next/font/local gives every src of a call the same descriptors, so each
// subset is its own call with its own unicode-range, and both name the same
// font-family. Both files are Montserrat 9.000 cut with Google's subsets and
// features; latin-ext from google/fonts ofl/montserrat/Montserrat[wght].ttf.
// next/font only takes literals, so the family name is written in both calls.

const montserrat = localFont({
  src: './fonts/Montserrat-latin.woff2',
  weight: '100 900',
  style: 'normal',
  display: 'swap',
  variable: '--font-montserrat',
  fallback: ['system-ui', 'sans-serif'],
  declarations: [
    { prop: 'font-family', value: "'TriciGo Montserrat'" },
    {
      prop: 'unicode-range',
      value:
        'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
    },
  ],
});

const montserratLatinExt = localFont({
  src: './fonts/Montserrat-latin-ext.woff2',
  weight: '100 900',
  style: 'normal',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  variable: '--font-montserrat-latin-ext',
  declarations: [
    { prop: 'font-family', value: "'TriciGo Montserrat'" },
    {
      prop: 'unicode-range',
      value:
        'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF',
    },
  ],
});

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
          {/* Global "no connection" indicator (parity with the mobile
              OfflineBanner). Inside I18nProvider so it can use t(). */}
          <WebOfflineBanner />
          <WebHeader />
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
