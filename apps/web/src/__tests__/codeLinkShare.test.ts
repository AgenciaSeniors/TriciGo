// ============================================================
// Share cards of the code links, TG-16 (gap 7).
//
// /refer/<code>, /promo/<code> and /gift/<code> are shared on WhatsApp. They
// are client pages with no metadata, so the preview was the home page's. Each
// one now has a layout with its own title and description and an image with
// the code.
//
// The code comes from the URL, so anyone can put any text there. The card
// shows it only when it is letters and digits; otherwise it shows the card
// without a code. Without that rule, tricigo.com/promo/<text> would put that
// text in a TriciGo preview.
// ============================================================

import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { resources } from '@tricigo/i18n/config';
import { codeLinkImageText, codeLinkMetadata, shareCode, type CodeLinkKind } from '../lib/codeLinkShare';
import { generateMetadata as referMetadata } from '../app/refer/[code]/layout';
import { generateMetadata as promoMetadata } from '../app/promo/[code]/layout';
import { generateMetadata as giftMetadata } from '../app/gift/[code]/layout';

const APP = [resolve(__dirname, '../app'), resolve(process.cwd(), 'src/app'), resolve(process.cwd(), 'apps/web/src/app')].find((p) =>
  existsSync(join(p, 'layout.tsx')),
)!;

const KINDS: CodeLinkKind[] = ['refer', 'promo', 'gift'];

describe('shareCode', () => {
  it('shows a code of letters and digits, in capitals', () => {
    expect(shareCode('abc123', 'gift')).toBe('ABC123');
    expect(shareCode('BIENVENIDA', 'gift')).toBe('BIENVENIDA');
    expect(shareCode(' perdon10 ', 'gift')).toBe('PERDON10');
  });

  it.each([
    ['empty', ''],
    ['missing', undefined],
    ['a space', 'Paga aqui'],
    ['an encoded tag', '%3Cb%3EGratis%3C%2Fb%3E'],
    ['an encoded space', 'PAGA%20AQUI'],
    ['punctuation', 'ABC!123'],
    ['a dot', 'tricigo.com'],
    ['too short', 'AB'],
    ['too long', 'A'.repeat(25)],
    ['an accent', 'CAFÉ10'],
  ])('shows no code for %s', (_label, raw) => {
    for (const kind of KINDS) expect(shareCode(raw, kind), kind).toBeNull();
  });
});

describe('codeLinkMetadata', () => {
  it('a referral link says who is invited and the code', () => {
    const meta = codeLinkMetadata('refer', 'abc123');
    expect(meta.title).toEqual({ absolute: '¡Te invitaron a TriciGo!' });
    expect(meta.description).toContain('ABC123');
    expect(meta.openGraph).toMatchObject({ title: '¡Te invitaron a TriciGo!', siteName: 'TriciGo', locale: 'es' });
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image', title: '¡Te invitaron a TriciGo!' });
  });

  it('a promo link says there is a discount and the code', () => {
    const meta = codeLinkMetadata('promo', 'bienvenida');
    // The root template adds "| TriciGo".
    expect(meta.title).toBe('¡Tienes un descuento!');
    expect(meta.description).toContain('BIENVENIDA');
  });

  it('a gift link asks to send a gift', () => {
    const meta = codeLinkMetadata('gift', 'abc123');
    expect(meta.title).toEqual({ absolute: 'Regálale saldo en TriciGo' });
    expect(meta.description).toMatch(/saldo/);
  });

  it.each(KINDS)('a %s link with any other text in the code shows the card without it', (kind) => {
    const hostile = 'Paga%20en%20evil.example';
    const meta = codeLinkMetadata(kind, hostile);
    const text = JSON.stringify(meta);
    expect(text).not.toMatch(/evil|Paga/i);
    expect(meta.description).toBe(codeLinkMetadata(kind, undefined).description);
  });

  it.each(KINDS)('a %s card leaves og:url out, so it keeps the address that was shared', (kind) => {
    expect(codeLinkMetadata(kind, 'abc123').openGraph).not.toHaveProperty('url');
  });
});

describe('codeLinkImageText', () => {
  it.each(KINDS)('the %s image shows the code only when it is valid', (kind) => {
    expect(codeLinkImageText(kind, 'abc123').code).toBe('ABC123');
    expect(codeLinkImageText(kind, 'Paga%20aqui').code).toBeNull();
    expect(codeLinkImageText(kind, 'abc123').headline).toBe(codeLinkMetadata(kind, 'abc123').openGraph?.title);
  });
});

describe('the code link layouts', () => {
  const layouts = { refer: referMetadata, promo: promoMetadata, gift: giftMetadata };

  it.each(KINDS)('%s/[code] gives its card from the URL code', async (kind) => {
    const meta = await layouts[kind]({ params: Promise.resolve({ code: 'abc123' }) });
    expect(meta).toEqual(codeLinkMetadata(kind, 'abc123'));
  });

  it.each(KINDS)('%s/[code] has its own share image, for X too', (kind) => {
    expect(existsSync(join(APP, kind, '[code]', 'opengraph-image.tsx'))).toBe(true);
    expect(existsSync(join(APP, kind, '[code]', 'twitter-image.tsx'))).toBe(true);
  });
});

// CR-01: sign-up accepts acquisition codes with hyphens (00619:
// code ~ '^[A-Z0-9-]{3,24}$', e.g. BOLSAS-VEDADO), and /refer forwards the URL
// code to applyInviteCode, so its card must show them.
describe('hyphenated acquisition codes on /refer', () => {
  it('shows BOLSAS-VEDADO in the card text, the description and the image', () => {
    expect(shareCode('bolsas-vedado', 'refer')).toBe('BOLSAS-VEDADO');
    expect(codeLinkMetadata('refer', 'bolsas-vedado').description).toContain('BOLSAS-VEDADO');
    expect(codeLinkImageText('refer', 'bolsas-vedado').code).toBe('BOLSAS-VEDADO');
  });

  it.each([
    ['a space', 'BOLSAS VEDADO'],
    ['an encoded space', 'BOLSAS%20VEDADO'],
    ['a dot', 'BOLSAS.VEDADO'],
    ['an underscore', 'BOLSAS_VEDADO'],
    ['an accent', 'BOLSAS-VÉDADO'],
    ['too short', 'A-'],
    ['too long', 'A-'.repeat(13)],
  ])('still shows no code for %s', (_label, raw) => {
    expect(shareCode(raw, 'refer')).toBeNull();
    expect(codeLinkMetadata('refer', raw).description).toBe(codeLinkMetadata('refer', undefined).description);
  });

  it('the gift card keeps letters and digits only', () => {
    expect(shareCode('ABC-123', 'gift')).toBeNull();
    expect(codeLinkImageText('gift', 'ABC-123').code).toBeNull();
  });
});

// CR-01 of pr1338-r2: the panel saves a promo code as support types it, so it
// can have a hyphen or an underscore, and the server takes it.
describe('the promo codes the panel can save', () => {
  it.each([
    ['verano-20', 'VERANO-20'],
    ['VERANO_20', 'VERANO_20'],
  ])('shows /promo/%s as %s in the description and the image', (raw, shown) => {
    expect(codeLinkMetadata('promo', raw).description).toContain(shown);
    expect(codeLinkImageText('promo', raw).code).toBe(shown);
  });

  it.each([
    ['a space', 'VERANO%2020'],
    ['a domain', 'evil.example'],
    ['a path', 'VERANO%2F20'],
    ['an accent', 'CUMPLEA%C3%91OS'],
    ['a text too long', 'PAGA-AQUI-'.repeat(3)],
  ])('still shows no code for %s', (_label, raw) => {
    expect(codeLinkImageText('promo', raw).code).toBeNull();
    expect(codeLinkMetadata('promo', raw).description).toBe(codeLinkMetadata('promo', undefined).description);
  });
});

// CR-01 of pr1338-r2 and r3. The card says the same in the description and in the
// image that the page names, whatever the link has. Next's own code says here what
// each of them gets.
describe('the description and the image agree on the code', () => {
  const require = createRequire(import.meta.url);
  const { getRouteMatcher } = require('next/dist/shared/lib/router/utils/route-matcher.js');
  const { getRouteRegex } = require('next/dist/shared/lib/router/utils/route-regex.js');
  const { getDynamicParam } = require('next/dist/shared/lib/router/utils/get-dynamic-param.js');
  const { fillMetadataSegment } = require('next/dist/lib/metadata/get-metadata-route.js');

  const codeIn = (route: string, path: string): string => getRouteMatcher(getRouteRegex(route))(path).code;

  /** The code each part of the card shows for tricigo.com/<kind>/<link>, or null. */
  function card(kind: 'refer' | 'promo', link: string) {
    const page = `/${kind}/[code]`;
    const param: string = getDynamicParam({ code: codeIn(page, `/${kind}/${link}`) }, 'code', 'd', page, null).value;
    const shown = codeLinkMetadata(kind, param).description!;
    const inImage = (name: string) => {
      const url: string = fillMetadataSegment(page, { code: param }, name);
      return codeLinkImageText(kind, codeIn(`${page}/${name}`, url)).code;
    };
    return {
      description: shown === codeLinkMetadata(kind, undefined).description ? null : /[A-Z0-9_-]{3,}/.exec(shown)![0],
      openGraph: inImage('opengraph-image'),
      twitter: inImage('twitter-image'),
    };
  }

  it.each([
    ['VERANO-20', 'VERANO-20'],
    ['verano%2D20', 'VERANO-20'],
    ['VERANO-20%20', 'VERANO-20'],
    ['%20%20VERANO-20', 'VERANO-20'],
    ['BOLSAS-VEDADO%20', 'BOLSAS-VEDADO'],
    // Another code: the text has a "%" in it.
    ['VERANO%252D20', null],
    ['VERANO-20%2520', null],
    ['VERANO%2020', null],
    ['VERANO-20%0A', null],
    ['VERANO-20%C2%A0', null],
    ['CUMPLEA%C3%91OS', null],
    ['%20', null],
  ])('/<kind>/%s shows %s', (link, code) => {
    for (const kind of ['refer', 'promo'] as const) {
      expect(card(kind, link), kind).toEqual({ description: code, openGraph: code, twitter: code });
    }
  });
});

// CR-02: the card texts live in the web catalogue, in the three languages.
describe('card texts in the web catalogue', () => {
  const CODE_SHARE_KEYS = [
    'refer_title', 'refer_desc', 'refer_desc_no_code', 'refer_label', 'refer_alt',
    'promo_title', 'promo_desc', 'promo_desc_no_code', 'promo_label', 'promo_alt',
    'gift_title', 'gift_desc', 'gift_label', 'gift_alt',
    'image_tagline',
  ];

  it.each(['es', 'en', 'pt'] as const)('has every card text in %s', (lng) => {
    const group = (resources[lng].web as unknown as Record<string, Record<string, string>>).code_share;
    for (const key of CODE_SHARE_KEYS) expect(group?.[key], `${lng}.code_share.${key}`).toBeTruthy();
    for (const key of ['refer_desc', 'promo_desc']) expect(group![key]).toContain('{{code}}');
  });

  it('the public link says it in Spanish', () => {
    expect(codeLinkMetadata('refer', 'abc123').description).toBe('Crea tu cuenta con el código ABC123 y pide tu primer viaje.');
    expect(codeLinkImageText('promo', undefined).tagline).toBe('Triciclos · Motos · Autos');
  });

  it('reuses the catalogue for another language', () => {
    expect(codeLinkMetadata('promo', 'bienvenida', 'en').description).toContain('BIENVENIDA');
    expect(codeLinkMetadata('promo', 'bienvenida', 'en').description).not.toMatch(/próximo|código/);
    expect(codeLinkImageText('refer', 'abc123', 'pt').codeLabel).not.toBe(codeLinkImageText('refer', 'abc123').codeLabel);
  });

  it('keeps Spanish literals out of the card code', () => {
    for (const file of ['codeLinkShare.ts', 'codeLinkImage.tsx']) {
      const text = readFileSync(join(__dirname, '..', 'lib', file), 'utf8');
      expect(text, file).not.toMatch(/Triciclos|Código|Regálale|Invitación|Te invitaron/);
    }
  });
});
