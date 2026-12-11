// Guardrail: no Spanish a person reads is written outside t() in the web's
// pages for signed-in use (follow-up of TG-92). With the web in English or
// Portuguese, text written straight into a page still showed in Spanish. The
// scanner and what it reports are described in
// packages/screen-test/src/untranslatedText.ts.

import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import {
  checkUntranslated,
  scanUntranslatedApp,
  type Allowed,
  type IgnoredFile,
} from '@tricigo/screen-test/untranslated-text';

/** Spanish that stays Spanish in every language, each with its reason. */
const ALLOWED: Allowed[] = [];

const MARKETING = 'marketing and SEO page, written for Spanish searches; translating it is a product decision (plan 2026-12-11-screen-texts-i18n)';
const LEGAL = 'legal text; translating it is a legal decision (plan 2026-12-11-screen-texts-i18n)';

/** Files nothing in is checked, each with its reason. */
const IGNORED_FILES: IgnoredFile[] = [
  ...[
    'src/lib/cities-content.ts',
    'src/lib/coverage-content.ts',
    'src/lib/coverage.ts',
    'src/lib/services-content.ts',
    'src/lib/services.ts',
    'src/lib/airport-routes.ts',
    'src/lib/uber-cuba-content.ts',
    'src/lib/home-faq.ts',
    'src/lib/siteMetadata.ts',
    'src/lib/siteJsonLd.ts',
    'src/app/page.tsx',
    'src/app/HomeClient.tsx',
    'src/app/empresas/page.tsx',
    'src/app/conductores/page.tsx',
    'src/app/contact/page.tsx',
    'src/app/uber-cuba/page.tsx',
    'src/app/blog/page.tsx',
    'src/app/blog/[slug]/page.tsx',
    'src/app/transporte/page.tsx',
    'src/app/transporte/[provincia]/page.tsx',
    'src/app/transporte/[provincia]/[ciudad]/page.tsx',
    'src/app/transporte/aeropuerto-la-habana/page.tsx',
    'src/app/transporte/aeropuerto-la-habana/[destino]/page.tsx',
    'src/components/ServiceLanding.tsx',
  ].map((file) => ({ file, reason: MARKETING })),
  ...['src/app/cookies/page.tsx', 'src/app/refunds/page.tsx', 'src/app/aml/page.tsx', 'src/app/delivery-policy/page.tsx'].map(
    (file) => ({ file, reason: LEGAL }),
  ),
  ...['src/app/opengraph-image.tsx', 'src/app/blog/[slug]/opengraph-image.tsx', 'src/lib/codeLinkImage.tsx', 'src/lib/codeLinkShare.ts'].map(
    (file) => ({ file, reason: 'preview of a shared link (WhatsApp, Facebook), rendered on the server in Spanish' }),
  ),
  { file: 'src/app/resumen-diario/baja/page.tsx', reason: 'only the team receives the daily digest, in Spanish' },
];

const findings = scanUntranslatedApp(join(__dirname, '..', '..'), ['src']);

describe('web text written outside t()', () => {
  it('reads the sources', () => {
    // A scanner that stopped finding text would pass the check below.
    expect(findings).toContainEqual(expect.objectContaining({ file: 'src/app/aml/page.tsx' }));
  });

  it('has no Spanish outside t(), apart from the texts and files listed with their reason', () => {
    expect(checkUntranslated(findings, ALLOWED, IGNORED_FILES)).toEqual([]);
  });
});
