import type { NextConfig } from 'next';
import { withSentryConfig } from '@sentry/nextjs/config';
import { transporteRedirects } from './src/lib/transporteRedirects';

// Content-Security-Policy for the public web app, built from its actual
// external origins:
//   - Mapbox GL: maps, vector tiles (fetched via XHR -> connect-src), and
//     web workers loaded from blob: URLs.
//   - Supabase: REST + Storage (https) and Realtime (wss).
//   - Sentry: browser error ingest (*.sentry.io).
//   - Nominatim: address fallback fetched directly in AddressAutocomplete,
//     and by the address of a point when Mapbox does not answer. A service
//     that lookup asks has to be named here (addressLookupCsp.test.ts).
//   - Stripe: libs are still bundled, so its script/frame/connect origins
//     are allowed defensively.
//   - PostHog: analytics events, only after the visitor accepts them in the
//     cookie banner (lib/webAnalytics.ts). Bundled, with external scripts
//     disabled, so it needs connect-src only (lib/webAnalytics POSTHOG_HOSTS).
// 'unsafe-inline'/'unsafe-eval' are required by Next.js hydration + Mapbox;
// the protection here is (a) restricting WHICH origins may load scripts /
// be connected to, and (b) frame-ancestors (anti-clickjacking), object-src,
// base-uri and form-action. img-src allows any https so map tiles from
// rotating tile subdomains keep loading.
//
// NOTE: a CSP can only be fully validated in a browser. If a legitimate
// resource is blocked after deploy, add its origin here (or temporarily
// switch the header key to `Content-Security-Policy-Report-Only`).
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https://*.mapbox.com https://js.stripe.com",
  "worker-src 'self' blob:",
  "child-src 'self' blob: https://js.stripe.com",
  "style-src 'self' 'unsafe-inline' https://api.mapbox.com",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.mapbox.com https://nominatim.openstreetmap.org https://*.sentry.io https://api.stripe.com https://us.i.posthog.com https://eu.i.posthog.com",
  "frame-src 'self' https://js.stripe.com https://hooks.stripe.com",
  "manifest-src 'self'",
  "media-src 'self'",
  "upgrade-insecure-requests",
].join('; ');

const nextConfig: NextConfig = {
  output: 'standalone',
  transpilePackages: ['@tricigo/api', '@tricigo/types', '@tricigo/utils'],
  // isomorphic-dompurify pulls in jsdom on the server (used to sanitize blog
  // post bodies during SSR). Keep it external so Next bundles it as a plain
  // node_modules require instead of trying to trace jsdom's dynamic requires.
  serverExternalPackages: ['isomorphic-dompurify'],
  // Everybody gets the title and the canonical in the <head>. Next streams those
  // of a page it renders per request (the blog) into the <body>, except for the
  // user agents that match this, and its own list does not have Googlebot.
  // Google ignores a canonical in the <body> (TG-16).
  htmlLimitedBots: /.*/,
  typescript: {
    // Pre-existing type error in packages/utils/src/analytics.ts
    // dynamic import('@tricigo/api') doesn't resolve during build type-check
    ignoreBuildErrors: true,
  },
  images: {
    // The optimizer downloads and decodes every image these patterns allow.
    // A `*.supabase.co` wildcard let anyone with a free Supabase project make
    // this server decode an image they wrote, so only our own project's public
    // Storage is allowed. Blog covers live on tricigo.com today.
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'lqaufszburqvlslpcuac.supabase.co',
        pathname: '/storage/v1/object/public/**',
      },
      { protocol: 'https', hostname: 'tricigo.com' },
    ],
  },
  async redirects() {
    return [
      // Old indexed slug. The renamed post it pointed to is now unpublished
      // (region-neutral pass), so redirect to the blog index instead of 404ing.
      {
        source: '/blog/para-que-no-te-claven-precio-taxi-cuba',
        destination: '/blog',
        permanent: true,
      },
      // The SMS that tells a package recipient to follow their delivery pointed
      // at /delivery/<share_token>, a route that never existed — the recipient
      // got a 404. Migration 00513 changes the trigger to emit /track/share/,
      // which is the page that actually renders the delivery. This redirect
      // covers any message already in the wild and any copy still carrying the
      // old shape.
      {
        source: '/delivery/:token',
        destination: '/track/share/:token',
        permanent: true,
      },
      // The old trip link. Its page read `rides` directly, which RLS hides from
      // anyone who is not part of the ride, so a valid link said "Viaje no
      // encontrado" (TG-131). One page for every shared link.
      {
        source: '/ride/share/:token',
        destination: '/track/share/:token',
        permanent: true,
      },
      ...transporteRedirects(),
    ];
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'origin-when-cross-origin' },
          { key: 'X-DNS-Prefetch-Control', value: 'on' },
          // Force HTTPS (incl. subdomains), but keep the max-age short (1 day) so a
          // transient TLS hiccup on a constrained network (e.g. Cuba/Starlink) can't
          // hard-lock a browser for years. Domain is not on the HSTS preload list, so
          // no `preload`. Also limit powerful browser features to what the app uses.
          { key: 'Strict-Transport-Security', value: 'max-age=86400; includeSubDomains' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
          { key: 'Content-Security-Policy', value: CONTENT_SECURITY_POLICY },
        ],
      },
      // The index and the share images, not the posts (/blog/<slug>). This goes
      // out with any status, so a post that failed to load stayed broken in the
      // browser for an hour. Next sets no-store for a post, and src/middleware.ts
      // for a page of the index that is missing or failed (TG-16).
      ...['/blog', '/blog/:slug/:image'].map((source) => ({
        source,
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=3600, stale-while-revalidate=86400' },
        ],
      })),
      // Private screens, and pages whose URL carries a token, a code or an id:
      // never in a search index (TG-16). A page with its own metadata.robots
      // keeps it; this header also covers the 'use client' pages that have none.
      {
        source: '/(book|rides|wallet|profile|notifications|negocios)(.*)',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
      {
        source:
          '/(account|app|auth|chat|ride|track|driver-profile|gift|refer|promo|resumen-diario|correos|login|complete-profile|verify-phone)/:path*',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
      {
        source: '/support/:ticketId+',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
      // The token in a share link is the access to the trip: the page must not
      // send its URL to another site in the Referer. These come after '/(.*)',
      // so they replace its Referrer-Policy (for the same key, the last match wins).
      {
        source: '/(track|ride)/share/:token*',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      {
        source: '/driver-profile/:userId*',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      // The gift QR scanner (TG-18) is the only page that may use the camera,
      // and only for this site's own code (self). Everything else keeps
      // camera=() from '/(.*)'; this rule comes after it, so it replaces the
      // header on this path only. The policy belongs to the document, so the
      // gift page opens the scanner with a full page load, not a client-side
      // navigation (src/__tests__/giftQrScanner.test.ts checks the headers,
      // src/screens/__tests__/giftScan.screen.test.tsx the plain links).
      {
        source: '/wallet/gift/scan',
        headers: [
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(self)' },
        ],
      },
      // The worker of the browser notices (TG-18). A browser looks for a new
      // version by itself; no copy in between may hand it an old one.
      {
        source: '/push-sw.js',
        headers: [
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
        ],
      },
      // BUG-202: Android Digital Asset Links + iOS Universal Links files
      // must be served with the correct Content-Type for autoVerify to work.
      // Files live at apps/web/public/.well-known/{assetlinks.json,apple-app-site-association}.
      {
        source: '/.well-known/assetlinks.json',
        headers: [
          { key: 'Content-Type', value: 'application/json' },
          { key: 'Cache-Control', value: 'public, max-age=3600' },
        ],
      },
      {
        source: '/.well-known/apple-app-site-association',
        headers: [
          { key: 'Content-Type', value: 'application/json' },
          { key: 'Cache-Control', value: 'public, max-age=3600' },
        ],
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  org: 'tricigo',
  project: 'tricigo-web',
  silent: !process.env.CI,
  widenClientFileUpload: true,
  authToken: process.env.SENTRY_AUTH_TOKEN,
});
