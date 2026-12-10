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
import { join, resolve } from 'node:path';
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
    expect(shareCode('abc123')).toBe('ABC123');
    expect(shareCode('BIENVENIDA')).toBe('BIENVENIDA');
    expect(shareCode(' perdon10 ')).toBe('PERDON10');
  });

  it.each([
    ['empty', ''],
    ['missing', undefined],
    ['a space', 'Paga aqui'],
    ['an encoded tag', '%3Cb%3EGratis%3C%2Fb%3E'],
    ['an encoded space', 'PAGA%20AQUI'],
    ['punctuation', 'ABC-123'],
    ['a dot', 'tricigo.com'],
    ['too short', 'AB'],
    ['too long', 'A'.repeat(25)],
    ['an accent', 'CAFÉ10'],
  ])('shows no code for %s', (_label, raw) => {
    expect(shareCode(raw)).toBeNull();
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
