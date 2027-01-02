// ============================================================
// The share cards run on the server (TG-16, CR-01).
//
// Next builds the layouts and the images of /refer, /promo and /gift with the
// server version of React, which has no createContext. react-i18next calls it
// as soon as it is imported, so a card that loads @tricigo/i18n or its /config
// ends in "createContext is not a function", only in the built site.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  // The test setup has already loaded i18n, so the cards must load everything again.
  vi.resetModules();
  vi.doMock('react-i18next', () => {
    throw new Error('createContext is not a function');
  });
});

const params = (code: string) => ({ params: Promise.resolve({ code }) });

describe('the share cards without react-i18next', () => {
  it('the /refer layout describes a code with hyphens and one with digits', async () => {
    const { generateMetadata } = await import('../app/refer/[code]/layout');
    for (const code of ['BOLSAS-VEDADO', '004Z90']) {
      const meta = await generateMetadata(params(code));
      expect(meta.description).toContain(code);
      expect(meta.openGraph).toMatchObject({ description: meta.description });
    }
  });

  it('the /promo and /gift layouts have their own title', async () => {
    const { generateMetadata: promo } = await import('../app/promo/[code]/layout');
    const { generateMetadata: gift } = await import('../app/gift/[code]/layout');
    expect((await promo(params('BIENVENIDA'))).description).toContain('BIENVENIDA');
    expect((await gift(params('ABC123'))).title).toBeTruthy();
  });

  it('the image has its texts in the three languages', async () => {
    const { codeLinkImageText } = await import('../lib/codeLinkShare');
    const texts = (['es', 'en', 'pt'] as const).map((locale) => codeLinkImageText('refer', 'BOLSAS-VEDADO', locale));
    expect(texts.map((t) => t.code)).toEqual(['BOLSAS-VEDADO', 'BOLSAS-VEDADO', 'BOLSAS-VEDADO']);
    expect(new Set(texts.map((t) => t.headline)).size).toBe(3);
  });
});
