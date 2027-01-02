// ============================================================
// The web's sitemap (src/app/sitemap.ts), TG-16.
//
// Every public page is listed, /delivery-policy and /recargar included; /book
// and /support are not (without a session they only offer the login, TG-127).
// A page carries lastModified only when there is a real date of its last edit;
// the pages that place TriciGo in Cuba are listed (decided 2026-11-27); the
// private pages stay out.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';

const posts = vi.hoisted(() => ({
  rows: [] as { slug: string; updated_at: string }[],
  fail: false,
  limit: 0,
  legal: [] as { slug: string; updated_at: string }[],
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        limit: async (n: number) => {
          posts.limit = n;
          if (posts.fail) throw new Error('network down');
          return { data: posts.rows, error: null };
        },
        in: async () => ({ data: posts.legal, error: null }),
      };
      return query;
    },
  }),
}));

import sitemap from '../app/sitemap';
import { getAllProvinceSlugs } from '../lib/coverage';
import { getAllCityParams } from '../lib/cities';
import { getAllServiceSlugs } from '../lib/services';
import { getAllRouteSlugs } from '../lib/airport-routes';
import { LEGAL_UPDATED, legalUpdatedText } from '../lib/legalDates';

beforeEach(() => {
  posts.rows = [];
  posts.fail = false;
  posts.limit = 0;
  posts.legal = [];
});

describe('sitemap', () => {
  it('lists the public pages, /recargar and /delivery-policy included', async () => {
    const urls = (await sitemap()).map((e) => e.url);
    for (const path of ['', '/blog', '/empresas', '/conductores', '/recargar', '/privacy', '/terms', '/refunds', '/delivery-policy', '/contact', '/aml', '/cookies']) {
      expect(urls).toContain(`https://tricigo.com${path}`);
    }
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('leaves out /book and /support, which without a session only offer the login', async () => {
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).not.toContain('https://tricigo.com/book');
    expect(urls).not.toContain('https://tricigo.com/support');
  });

  it('dates only the pages with a real date of their last edit', async () => {
    const dated = async () =>
      Object.fromEntries(
        (await sitemap())
          .filter((e) => e.lastModified)
          .map((e) => [e.url.replace('https://tricigo.com', ''), (e.lastModified as Date).toISOString().slice(0, 10)]),
      );
    // Without Supabase, only the legal pages whose text is in the code.
    expect(await dated()).toEqual({ ...LEGAL_UPDATED });

    posts.rows = [
      { slug: 'a', updated_at: '2026-10-01T10:00:00.000Z' },
      { slug: 'b', updated_at: '2026-11-02T10:00:00.000Z' },
    ];
    posts.legal = [{ slug: 'terms', updated_at: '2026-07-03T10:00:00.000Z' }];
    expect(await dated()).toEqual({
      ...LEGAL_UPDATED,
      '/terms': '2026-07-03',
      '/blog': '2026-11-02',
      '/blog/a': '2026-10-01',
      '/blog/b': '2026-11-02',
    });
  });

  it('writes the legal dates in Spanish for the page', () => {
    expect(legalUpdatedText('/refunds')).toBe('18 de diciembre de 2026');
    expect(legalUpdatedText('/delivery-policy')).toBe('18 de diciembre de 2026');
  });

  it('a blog post carries the date it was last edited', async () => {
    posts.rows = [{ slug: 'como-pedir-un-triciclo', updated_at: '2026-11-02T10:00:00.000Z' }];
    const entries = await sitemap();
    const post = entries.find((e) => e.url === 'https://tricigo.com/blog/como-pedir-un-triciclo');
    expect(post?.lastModified).toEqual(new Date('2026-11-02T10:00:00.000Z'));
  });

  it('lists up to 1000 posts, as many as one request returns (TG-16, gap 10)', async () => {
    posts.rows = Array.from({ length: 150 }, (_, i) => ({ slug: `post-${i}`, updated_at: '2026-11-02T10:00:00.000Z' }));
    const entries = await sitemap();
    expect(posts.limit).toBe(1000);
    expect(entries.filter((e) => e.url.startsWith('https://tricigo.com/blog/'))).toHaveLength(150);
  });

  it('lists every page that places TriciGo in Cuba (TG-16)', async () => {
    const urls = (await sitemap()).map((e) => e.url);
    const expected = [
      '/transporte',
      ...getAllProvinceSlugs().map((p) => `/transporte/${p}`),
      ...getAllCityParams().map(({ provincia, ciudad }) => `/transporte/${provincia}/${ciudad}`),
      '/transporte/aeropuerto-la-habana',
      ...getAllRouteSlugs().map((r) => `/transporte/aeropuerto-la-habana/${r}`),
      ...getAllServiceSlugs().map((s) => `/${s}`),
      '/uber-cuba',
    ];
    expect(getAllProvinceSlugs()).toHaveLength(16);
    expect([...getAllServiceSlugs()].sort()).toEqual(['auto', 'mensajeria', 'moto', 'triciclo']);
    for (const path of expected) expect(urls).toContain(`https://tricigo.com${path}`);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('keeps the private pages out', async () => {
    const urls = (await sitemap()).map((e) => e.url);
    for (const url of urls) {
      expect(url).not.toMatch(/\/(login|track|ride|rides|refer|promo|gift|wallet|account|app|auth)(\/|$)/);
    }
  });

  it('without the blog posts it still lists the static pages', async () => {
    posts.fail = true;
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).toContain('https://tricigo.com/delivery-policy');
    expect(urls.some((u) => u.includes('/blog/'))).toBe(false);
  });
});
