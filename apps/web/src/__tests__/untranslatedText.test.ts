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
const ALLOWED: Allowed[] = [
  { text: 'Go', reason: 'the brand TriciGo, written Trici<span>Go</span> to color the Go' },
  { text: 'ID:', reason: 'label of the ride\'s short id; ID is the same in every language' },
  { text: 'km', reason: 'unit, the same in every language' },
  { text: 'min', reason: 'unit, the same in every language' },
  { text: 'Trici', reason: 'the brand TriciGo, written Trici<span>Go</span> to color the Go' },
  { text: 'WhatsApp', reason: 'brand name' },
  { text: 'x', reason: 'the multiplication sign of the bad-weather fare multiplier (1.2x)' },
  { text: 'TriciGo', file: 'src/app/app/client/wallet/page.tsx', reason: 'brand name' },
  { text: 'App Store', file: 'src/app/app/driver/profile/documents/DriverDocumentsContent.tsx', reason: 'store name (Google Play, App Store)' },
  { text: 'Google Play', file: 'src/app/app/driver/profile/documents/DriverDocumentsContent.tsx', reason: 'store name (Google Play, App Store)' },
  { text: 'soporte@tricigo.com', file: 'src/app/app/driver/profile/documents/DriverDocumentsContent.tsx', reason: 'an e-mail address' },
  { text: 'TriciCoin', file: 'src/app/book/page.tsx', reason: 'alt text of the TriciCoin coin image: the currency\'s name, the same in every language' },
  { text: 'USD', file: 'src/app/book/page.tsx', reason: 'currency code, the same in every language' },
  { text: '¡Gracias!', file: 'src/app/chat/[rideId]/page.tsx', reason: 'the chat message a quick reply sends: the Cuban driver reads it in Spanish (the chip shows web:chat.quick_* translated)' },
  { text: '5 minutos más', file: 'src/app/chat/[rideId]/page.tsx', reason: 'the chat message a quick reply sends: the Cuban driver reads it in Spanish (the chip shows web:chat.quick_* translated)' },
  { text: 'Espérame por favor', file: 'src/app/chat/[rideId]/page.tsx', reason: 'the chat message a quick reply sends: the Cuban driver reads it in Spanish (the chip shows web:chat.quick_* translated)' },
  { text: 'Código de referido inválido', file: 'src/app/complete-profile/page.tsx', reason: 'not shown: compared with the message referralService.applyInviteCode throws (REFERRAL_CODE_INVALID)' },
  { text: 'Solicita la cuenta corporativa de TriciGo para tu empresa: viajes de tus empleados con presupuesto y control.', file: 'src/app/empresas/registro/layout.tsx', reason: 'page metadata (description, Open Graph) rendered on the server in Spanish for search engines and link previews' },
  { text: 'Algo salió mal', file: 'src/app/global-error.tsx', reason: 'global-error replaces the root layout and its I18nProvider: nothing initializes i18n there and the last-resort page must not depend on it' },
  { text: 'Ha ocurrido un error inesperado. Nuestro equipo ha sido notificado.', file: 'src/app/global-error.tsx', reason: 'global-error replaces the root layout and its I18nProvider: nothing initializes i18n there and the last-resort page must not depend on it' },
  { text: 'Intentar de nuevo', file: 'src/app/global-error.tsx', reason: 'global-error replaces the root layout and its I18nProvider: nothing initializes i18n there and the last-resort page must not depend on it' },
  { text: 'CUI 54552055 &middot; Nr. Reg. Com. J2026027319006', file: 'src/app/profile/about/page.tsx', reason: 'registration numbers of MACH DIGITAL TECH S.R.L. (Romania), legal identifiers' },
  { text: 'soporte@tricigo.com', file: 'src/app/profile/about/page.tsx', reason: 'an e-mail address' },
  { text: 'Str. Lungă nr. 149, Ap. P3, Brașov,', file: 'src/app/profile/about/page.tsx', reason: 'postal address of MACH DIGITAL TECH S.R.L. (Romania)' },
  { text: 'T', file: 'src/app/profile/about/page.tsx', reason: 'the logo\'s letter' },
  { text: 'TriciGo', file: 'src/app/profile/about/page.tsx', reason: 'brand name' },
  { text: 'Admin', file: 'src/app/profile/corporate/page.tsx', reason: 'the same word in es, en and pt (badge of a company admin)' },
  { text: 'Período: ${}', file: 'src/app/profile/corporate/page.tsx', reason: 'text of the corporate invoice PDF (jsPDF), a fiscal document issued in Spanish with es-CU formats; translating it is a product and legal decision' },
  { text: 'Teléfono', file: 'src/app/profile/corporate/page.tsx', reason: 'column of the corporate invoice PDF (jsPDF), a fiscal document issued in Spanish; translating it is a product and legal decision' },
  { text: 'TriciCoin', file: 'src/app/profile/corporate/page.tsx', reason: 'the currency\'s name, the same in every language' },
  { text: 'soporte@tricigo.com', file: 'src/app/profile/help/page.tsx', reason: 'an e-mail address' },
  { text: 'Avatar', file: 'src/app/profile/page.tsx', reason: 'the same word in es, en and pt (alt text of the profile photo)' },
  { text: 'TriciGo', file: 'src/app/profile/safety/page.tsx', reason: 'the brand as the title of a notification or of the share sheet, the same in every language' },
  { text: 'Español', file: 'src/app/profile/settings/page.tsx', reason: 'a language in its own language' },
  { text: 'Juan Pérez', file: 'src/app/profile/trusted-contacts/page.tsx', reason: 'a person\'s name used as a placeholder' },
  { text: 'TriciCoin', file: 'src/app/recargar/page.tsx', reason: 'the currency\'s name, the same in every language' },
  { text: 'USD', file: 'src/app/recargar/page.tsx', reason: 'currency code' },
  { text: 'TriciGo', file: 'src/app/track/[id]/DeliveryShareButton.tsx', reason: 'the brand as the title of a notification or of the share sheet, the same in every language' },
  { text: 'kg', file: 'src/app/track/[id]/page.tsx', reason: 'unit, the same in every language' },
  { text: 'SOS activado por pasajero (web) durante viaje', file: 'src/app/track/[id]/page.tsx', reason: 'description of the SOS incident sent to the server; the safety team reads it in Spanish' },
  { text: 'TriciGo', file: 'src/app/track/[id]/page.tsx', reason: 'the brand as the title of a notification or of the share sheet, the same in every language' },
  { text: 'Powered by', file: 'src/app/track/share/[token]/page.tsx', reason: 'tagline next to the TriciGo logo, written in English in every language like the logo itself' },
  { text: '&larr;', file: 'src/app/wallet/gift/page.tsx', reason: 'arrow symbol' },
  { text: '+53XXXXXXXX', file: 'src/app/wallet/gift/page.tsx', reason: 'phone number format, the same in every language' },
  { text: '&larr;', file: 'src/app/wallet/gift/scan/page.tsx', reason: 'arrow symbol' },
  { text: '&asymp;', file: 'src/app/wallet/page.tsx', reason: 'symbols and currency code, the same in every language' },
  { text: '&asymp; $', file: 'src/app/wallet/page.tsx', reason: 'symbols and currency code, the same in every language' },
  { text: '&middot;', file: 'src/app/wallet/page.tsx', reason: 'separator dot' },
  { text: 'USD &middot;', file: 'src/app/wallet/page.tsx', reason: 'symbols and currency code, the same in every language' },
  { text: '&middot;', file: 'src/app/web-footer.tsx', reason: 'separator dot' },
  { text: '&middot; CUI 54552055 &middot; Nr. Reg. Com. J2026027319006 &middot; Str. Lungă nr. 149, Ap. P3, Brașov,', file: 'src/app/web-footer.tsx', reason: 'registration numbers and postal address of MACH DIGITAL TECH S.R.L. (Romania), legal identifiers' },
  { text: 'ANPC — Soluționarea Alternativă a Litigiilor (SAL)', file: 'src/app/web-footer.tsx', reason: 'name of the Romanian consumer-protection service (ANPC SAL), required by NETOPIA; a legal name in Romanian' },
  { text: 'App Store', file: 'src/app/web-footer.tsx', reason: 'store name (Google Play, App Store)' },
  { text: 'Google Play', file: 'src/app/web-footer.tsx', reason: 'store name (Google Play, App Store)' },
  { text: 'NETOPIA Payments', file: 'src/app/web-footer.tsx', reason: 'brand: the payment processor\'s badge' },
  { text: 'Soluționarea Online a Litigiilor (SOL)', file: 'src/app/web-footer.tsx', reason: 'name of the EU online dispute resolution service in Romanian (SOL), required by NETOPIA; a legal name' },
  { text: 'TriciGo &copy;', file: 'src/app/web-footer.tsx', reason: 'brand and the copyright sign' },
  { text: 'TriciGo', file: 'src/app/web-header.tsx', reason: 'brand name' },
  { text: 'MODO DEMO · ${} · NO PRODUCCIÓN', file: 'src/components/DemoBanner.tsx', reason: 'banner shown only in demo builds (NEXT_PUBLIC_DEMO_MODE), for the team' },
  { text: 'Brasília', file: 'src/config/demo.ts', reason: 'name of a city, shown only in demo builds' },
  { text: 'La Habana', file: 'src/config/demo.ts', reason: 'name of a city, shown only in demo builds' },
  { text: 'Rio de Janeiro', file: 'src/config/demo.ts', reason: 'name of a city, shown only in demo builds' },
  { text: 'PDF', file: 'src/app/profile/corporate/page.tsx', reason: 'a file type on the invoice download button, the same in es, en and pt' },
  { text: 'Ticket', file: 'src/app/support/[ticketId]/page.tsx', reason: 'title while the ticket\'s subject loads: the same word in es, en and pt' },
  { text: '· ~${} min', file: 'src/app/track/[id]/page.tsx', reason: 'a time and its unit (minutes), the same in es, en and pt' },
  { text: '${} (${}s)', file: 'src/app/verify-phone/page.tsx', reason: 'a translated label and a countdown in seconds' },
  { text: '${} m', file: 'src/components/HomeDashboard.tsx', reason: 'a distance and its unit (metres), the same in es, en and pt' },
  { text: '${} km', file: 'src/components/HomeDashboard.tsx', reason: 'a distance and its unit (kilometres), the same in es, en and pt' },
];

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
