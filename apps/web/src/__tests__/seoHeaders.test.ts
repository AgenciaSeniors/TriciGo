// ============================================================
// Search-index and Referer headers of the web (next.config.ts), TG-16.
//
// Private screens and pages whose URL carries a token, a code or an id must
// say noindex; share links must not send their URL (the token is the access
// to the trip) in the Referer. Public pages keep the defaults.
//
// Each header source is compiled with Next's own buildCustomRoute, the code
// that turns `source` into the regex the server matches, so a pattern that
// does not match the way it reads fails here and not after a deploy.
// ============================================================

import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import nextConfig from '../../next.config';

const require = createRequire(import.meta.url);
const { buildCustomRoute } = require('next/dist/lib/build-custom-route.js') as {
  buildCustomRoute: (type: 'header', route: { source: string }) => { regex: string };
};

type HeaderRule = { source: string; headers: { key: string; value: string }[] };

let rules: HeaderRule[] = [];

/** The headers Next sends for `path`: every matching rule, the last one winning per key. */
async function headersFor(path: string): Promise<Record<string, string>> {
  if (!rules.length) rules = (await nextConfig.headers!()) as HeaderRule[];
  const out: Record<string, string> = {};
  for (const rule of rules) {
    const { regex } = buildCustomRoute('header', rule);
    if (!new RegExp(regex).test(path)) continue;
    for (const h of rule.headers) out[h.key.toLowerCase()] = h.value;
  }
  return out;
}

const PRIVATE = [
  '/account/delete',
  '/app/client/wallet',
  '/app/driver/wallet',
  '/auth/callback',
  '/auth/email-confirmed',
  '/chat/3b0c8f1e-0000-4000-8000-000000000000',
  '/ride/share/abc123def456abc123def456',
  '/track/3b0c8f1e-0000-4000-8000-000000000000',
  '/track/share/abc123def456abc123def456',
  '/driver-profile/3b0c8f1e-0000-4000-8000-000000000000',
  '/gift/ABC123',
  '/refer/ABC123',
  '/promo/BIENVENIDA',
  '/resumen-diario/baja',
  '/correos/baja',
  '/login',
  '/book',
  '/complete-profile',
  '/verify-phone',
  '/support/3b0c8f1e-0000-4000-8000-000000000000',
  '/rides',
  '/wallet',
  '/profile/edit',
  '/notifications',
  '/negocios',
];

const PUBLIC = [
  '/',
  '/blog',
  '/blog/como-pedir-un-triciclo',
  '/support',
  '/terms',
  '/privacy',
  '/conductores',
  '/empresas',
  '/recargar',
  '/delivery-policy',
  // The pages that place TriciGo in Cuba (TG-16).
  '/transporte',
  '/transporte/la-habana',
  '/transporte/la-habana/habana-vieja',
  '/transporte/aeropuerto-la-habana',
  '/transporte/aeropuerto-la-habana/vedado',
  '/triciclo',
  '/moto',
  '/auto',
  '/mensajeria',
  '/uber-cuba',
];

describe('web headers: search index', () => {
  it.each(PRIVATE)('%s is noindex', async (path) => {
    expect((await headersFor(path))['x-robots-tag']).toBe('noindex, nofollow');
  });

  it.each(PUBLIC)('%s can be indexed', async (path) => {
    expect((await headersFor(path))['x-robots-tag']).toBeUndefined();
  });
});

// A header from next.config.ts goes out with any status, and Next keeps it
// instead of its own. On a post it made the browser hold on to a 404 or a 500
// for an hour after the post was back (TG-16). Without it Next sends no-store.
describe('web headers: how long the browser keeps the blog', () => {
  const HOUR = 'public, max-age=3600, stale-while-revalidate=86400';

  it.each(['/blog', '/blog/como-pedir-un-triciclo/opengraph-image-1abc'])('%s: an hour', async (path) => {
    expect((await headersFor(path))['cache-control']).toBe(HOUR);
  });

  it('a post: what Next says', async () => {
    expect((await headersFor('/blog/como-pedir-un-triciclo'))['cache-control']).toBeUndefined();
  });
});

describe('web headers: Referer', () => {
  it.each([
    '/track/share/abc123def456abc123def456',
    '/ride/share/abc123def456abc123def456',
    '/driver-profile/3b0c8f1e-0000-4000-8000-000000000000',
  ])('%s sends no Referer', async (path) => {
    expect((await headersFor(path))['referrer-policy']).toBe('no-referrer');
  });

  it.each(['/', '/book', '/track/3b0c8f1e-0000-4000-8000-000000000000', '/blog'])(
    '%s keeps the site default',
    async (path) => {
      expect((await headersFor(path))['referrer-policy']).toBe('origin-when-cross-origin');
    },
  );

  it('every page keeps the security headers', async () => {
    for (const path of [...PRIVATE, ...PUBLIC]) {
      const h = await headersFor(path);
      expect(h['x-frame-options'], path).toBe('DENY');
      expect(h['content-security-policy'], path).toBeTruthy();
    }
  });
});

describe('web redirects: a shared trip has one page (TG-131)', () => {
  it.each(['/ride/share/:token', '/delivery/:token'])('%s goes to /track/share', async (source) => {
    const rule = (await nextConfig.redirects!() as { source: string; destination: string }[]).find((x) => x.source === source);
    expect(rule?.destination).toBe('/track/share/:token');
  });
});
