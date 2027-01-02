// ============================================================
// Blog index pagination (TG-16, gap 10).
//
// Before, /blog showed the 50 newest posts and nothing else: post 51 and later
// had no link from the index. Now the index shows BLOG_PAGE_SIZE posts per
// page, with links to the pages around it, and page 2 onwards declares its own
// canonical so Google does not fold it into /blog.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import {
  BLOG_PAGE_SIZE,
  blogPageHref,
  blogPageSlice,
  parseBlogPage,
  searchBlogPosts,
} from '../lib/blogPagination';

// src/middleware.ts reads every page, the first one too, and hands it over
// (TG-361). What it reads and how it searches is in blogMiddleware.test.ts.
const posts = vi.hoisted(() => ({ view: vi.fn() }));
vi.mock('@/lib/blogView', () => ({ readBlogView: posts.view }));
vi.mock('next/image', () => ({
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import BlogPage, { generateMetadata } from '../app/blog/page';

function fakePosts(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `id-${i + 1}`,
    slug: `post-${i + 1}`,
    title_es: `Post número ${i + 1}`,
    excerpt_es: i === 0 ? 'Cómo pedir un triciclo' : `Resumen ${i + 1}`,
    cover_image_url: null,
    published_at: '2026-11-01T15:00:00Z',
  }));
}

async function render(searchParams: { page?: string; q?: string }): Promise<string> {
  return renderToString(await BlogPage({ searchParams: Promise.resolve(searchParams) }));
}

/** Titles shown on the page, in order. */
function titles(html: string): number[] {
  return [...html.matchAll(/<h2[^>]*>Post número (\d+)<\/h2>/g)].map((m) => Number(m[1]));
}

beforeEach(() => {
  posts.view.mockReset();
});

/** What the middleware hands to page 1 for these posts and this search. */
function firstPageOf(list: ReturnType<typeof fakePosts>, q = '') {
  posts.view.mockResolvedValue(blogPageSlice(searchBlogPosts(list, q), 1));
}

describe('parseBlogPage', () => {
  it('reads page 1 when the parameter is missing or empty', () => {
    expect(parseBlogPage(undefined)).toBe(1);
    expect(parseBlogPage('')).toBe(1);
  });

  it('reads a positive whole number', () => {
    expect(parseBlogPage('1')).toBe(1);
    expect(parseBlogPage('7')).toBe(7);
  });

  it('rejects anything else', () => {
    for (const raw of ['0', '-1', '2.5', 'abc', '02', ' 2', '1e3', '9999999']) {
      expect(parseBlogPage(raw), raw).toBeNull();
    }
    expect(parseBlogPage(['2', '3'])).toBeNull();
  });
});

// F83 (TG-128): "como pedir" found nothing because the post says "Cómo pedir",
// and words that are only in the body were never searched.
describe('searchBlogPosts', () => {
  const list = [
    { title_es: 'Cómo pedir un triciclo', excerpt_es: 'Guía rápida', body_es: '<p>Abre la app y elige el vehículo.</p>' },
    { title_es: 'Tarifas en La Habana', excerpt_es: null, body_es: 'Pagas en efectivo o con TriciCoin.' },
    { title_es: 'Mensajería', excerpt_es: 'Envíos', body_es: null },
  ];
  const found = (q: string) => searchBlogPosts(list, q).map((p) => p.title_es);

  it('finds a word typed without its accent, and one typed with an accent the post lacks', () => {
    expect(found('como pedir')).toEqual(['Cómo pedir un triciclo']);
    expect(found('MENSAJERIA')).toEqual(['Mensajería']);
    expect(found('habána')).toEqual(['Tarifas en La Habana']);
  });

  it('searches the body, without its HTML', () => {
    expect(found('efectivo')).toEqual(['Tarifas en La Habana']);
    expect(found('vehiculo')).toEqual(['Cómo pedir un triciclo']);
    expect(found('p>')).toEqual([]);
  });

  it('finds the words in any order and place', () => {
    expect(found('triciclo guia')).toEqual(['Cómo pedir un triciclo']);
    expect(found('triciclo efectivo')).toEqual([]);
  });

  it('gives every post for an empty search', () => {
    expect(found('  ')).toHaveLength(3);
  });
});

describe('blogPageSlice', () => {
  const items = Array.from({ length: BLOG_PAGE_SIZE * 2 + 3 }, (_, i) => i);

  it('cuts the page it is asked for', () => {
    expect(blogPageSlice(items, 1)).toEqual({ items: items.slice(0, BLOG_PAGE_SIZE), page: 1, pages: 3 });
    expect(blogPageSlice(items, 3)).toEqual({ items: items.slice(BLOG_PAGE_SIZE * 2), page: 3, pages: 3 });
  });

  it('has no page past the last one', () => {
    expect(blogPageSlice(items, 4)).toBeNull();
  });

  it('keeps page 1 when there is nothing to show', () => {
    expect(blogPageSlice([], 1)).toEqual({ items: [], page: 1, pages: 1 });
    expect(blogPageSlice([], 2)).toBeNull();
  });
});

describe('blogPageHref', () => {
  it('sends page 1 to /blog', () => {
    expect(blogPageHref(1)).toBe('/blog');
    expect(blogPageHref(2)).toBe('/blog?page=2');
  });

  it('keeps the search', () => {
    expect(blogPageHref(1, 'moto')).toBe('/blog?q=moto');
    expect(blogPageHref(3, 'taxi & moto')).toBe('/blog?q=taxi+%26+moto&page=3');
  });
});

describe('/blog', () => {
  it('names each result link by its visible title, with or without a cover', async () => {
    const list = fakePosts(BLOG_PAGE_SIZE + 2).map((post, i) => ({
      ...post,
      cover_image_url: i === BLOG_PAGE_SIZE ? '/cover.webp' : null,
    }));
    posts.view.mockResolvedValue(blogPageSlice(list, 2));
    const root = document.createElement('div');
    root.innerHTML = await render({ page: '2', q: 'Post' });

    const headings = root.querySelectorAll('article h2');
    expect(headings).toHaveLength(2);
    expect(headings[0]!.closest('article')?.querySelector('img')?.getAttribute('src')).toBe('/cover.webp');
    expect(headings[1]!.closest('article')?.querySelector('img')).toBeNull();
    headings.forEach((heading, i) => {
      const link = heading.closest('a')!;
      expect(link.getAttribute('aria-label')).toBe(heading.textContent);
      expect(link.getAttribute('href')).toBe(`/blog/${list[BLOG_PAGE_SIZE + i]!.slug}`);
    });
    expect(root.querySelector('a[rel="prev"]')?.textContent).toContain('Más recientes');
  });

  it('names a post without a title by its address, on the card and to a screen reader (TG-452)', async () => {
    const list = fakePosts(2).map((post, i) => ({
      ...post,
      slug: i === 0 ? 'viaje-al-centro' : 'pedir-un-auto',
      title_es: ' ',
      excerpt_es: i === 0 ? 'Resumen breve' : null,
    }));
    posts.view.mockResolvedValue(blogPageSlice(list, 1));
    const root = document.createElement('div');
    root.innerHTML = await render({});

    expect(Array.from(root.querySelectorAll('article h2'), (h2) => [h2.textContent, h2.closest('a')?.getAttribute('aria-label')])).toEqual([
      ['Viaje al centro', 'Viaje al centro'],
      ['Pedir un auto', 'Pedir un auto'],
    ]);
  });

  // jsdom checks the layout rules. See docs/qa/tg17/blog for Chromium measurements.
  it('lets the search field and submit button wrap without losing the query', async () => {
    const q = 'transportealaeropuertodelahabana';
    firstPageOf([], q);
    const root = document.createElement('div');
    root.innerHTML = await render({ q });
    const form = root.querySelector('form')!;
    const input = form.querySelector('input')!;
    expect(form.method).toBe('get');
    expect(form.getAttribute('action')).toBe('/blog');
    expect(input.value).toBe(q);
    expect(root.querySelector('main')!.textContent).toContain(q);
    expect(form.style.flexWrap).toBe('wrap');
    expect(input.getAttribute('style')).toContain('flex:1 1 10rem');
    expect(input.getAttribute('style')).toContain('min-width:0');
    expect(root.querySelector('main')!.style.overflowWrap).toBe('anywhere');
  });

  it('uses the themed placeholder with a keyboard focus indicator for an empty search', async () => {
    firstPageOf([]);
    const root = document.createElement('div');
    root.innerHTML = await render({});
    const input = root.querySelector('input')!;
    expect(input.value).toBe('');
    expect(input.classList.contains('input-base')).toBe(true);
    expect(input.getAttribute('style')).toContain('outline:revert');
  });

  it('keeps both page links and bounds the space around post text', async () => {
    posts.view.mockResolvedValue(blogPageSlice(fakePosts(BLOG_PAGE_SIZE * 2 + 1), 2));
    const root = document.createElement('div');
    root.innerHTML = await render({ page: '2', q: 'Post' });
    const nav = root.querySelector('nav')!;
    expect(Array.from(nav.querySelectorAll('a'), a => a.getAttribute('href'))).toEqual([
      '/blog?q=Post',
      '/blog?q=Post&page=3',
    ]);
    expect(nav.style.flexWrap).toBe('wrap');
    expect(root.querySelector('main')!.style.paddingInline).toBe('min(1.5rem, 5vw)');
    const titles = root.querySelectorAll('article h2');
    expect(titles).toHaveLength(BLOG_PAGE_SIZE);
    for (const title of titles) {
      expect(title.parentElement!.style.paddingInline).toBe('min(1.5rem, 5vw)');
    }
  });

  it('shows the first page with a link to the next one', async () => {
    firstPageOf(fakePosts(BLOG_PAGE_SIZE + 5));
    const html = await render({});
    expect(titles(html)).toEqual(Array.from({ length: BLOG_PAGE_SIZE }, (_, i) => i + 1));
    expect(html).toContain('href="/blog?page=2"');
    expect(html).toContain('Página 1 de 2');
  });

  it('shows page 2 with a link back to /blog', async () => {
    posts.view.mockResolvedValue(blogPageSlice(fakePosts(BLOG_PAGE_SIZE + 5), 2));
    const html = await render({ page: '2' });
    expect(titles(html)).toEqual(Array.from({ length: 5 }, (_, i) => BLOG_PAGE_SIZE + i + 1));
    expect(html).toContain('href="/blog"');
    expect(html).not.toContain('href="/blog?page=3"');
  });

  it('has no page links when everything fits', async () => {
    firstPageOf(fakePosts(3));
    const html = await render({});
    expect(titles(html)).toEqual([1, 2, 3]);
    expect(html).not.toContain('Página 1 de 1');
    expect(html).not.toContain('?page=');
  });

  it('searches every post, not only the first page', async () => {
    firstPageOf(fakePosts(BLOG_PAGE_SIZE * 2), 'Post número 20');
    const html = await render({ q: 'Post número 20' });
    expect(titles(html)).toEqual([20]);
  });

  // TG-46's browser smoke saw /blog scroll 12 px sideways at 360 px in CI: the
  // search box would not shrink below its natural width (size=20, so it
  // depends on the font), and the "Buscar" button went past the edge.
  it('lets the search box shrink on a narrow phone', async () => {
    firstPageOf(fakePosts(3));
    const html = await render({});
    const input = html.match(/<input[^>]*type="search"[^>]*>/)?.[0] ?? '';
    expect(input).toMatch(/min-width:0/);
  });

  it('with no result, offers to clear the search and to see every post', async () => {
    firstPageOf(fakePosts(3), 'zzz');
    const html = await render({ q: 'zzz' });
    expect(titles(html)).toEqual([]);
    expect(html).toContain('No encontramos publicaciones');
    expect(html).toMatch(/<a[^>]*href="\/blog"[^>]*>Ver todas las publicaciones<\/a>/);
  });

  // Nothing handed over means the middleware's read failed: the reader gets a
  // retry, not an empty list (TG-317, TG-361).
  it('offers a retry when nothing was handed over', async () => {
    posts.view.mockRejectedValue(new Error('Blog read failed'));
    const html = await render({});
    expect(html).toContain('Reintentar');
    expect(html).not.toMatch(/Sin publicaciones|No encontramos publicaciones/);
  });

  it('keeps the search in the page links', async () => {
    firstPageOf(fakePosts(BLOG_PAGE_SIZE * 2), 'Post');
    const html = await render({ q: 'Post' });
    expect(html).toContain('href="/blog?q=Post&amp;page=2"');
  });
});

describe('/blog metadata', () => {
  async function meta(searchParams: { page?: string; q?: string | string[] }) {
    return generateMetadata({ searchParams: Promise.resolve(searchParams) });
  }

  it('leaves page 1 to the layout', async () => {
    expect(await meta({})).toEqual({});
    expect(await meta({ page: '1' })).toEqual({});
  });

  it.each(['2', '3'])('identifies page %s in the document and share previews', async (page) => {
    const title = `Blog, página ${page}`;
    const canonical = `https://tricigo.com/blog?page=${page}`;
    const shareTitle = `${title} | TriciGo`;
    expect(await meta({ page })).toEqual({
      title,
      alternates: { canonical },
      openGraph: expect.objectContaining({ title: shareTitle, url: canonical }),
      twitter: expect.objectContaining({ title: shareTitle, card: 'summary_large_image' }),
    });
  });

  it('indexes repeated searches according to their first value', async () => {
    expect(await meta({ q: ['viaje', ''] })).toEqual({ robots: { index: false, follow: true } });
    expect(await meta({ q: ['  ', 'viaje'], page: '2' })).toEqual(await meta({ page: '2' }));
  });

  it('keeps search results out of the index', async () => {
    expect(await meta({ q: 'moto' })).toEqual({ robots: { index: false, follow: true } });
    expect(await meta({ q: 'moto', page: '2' })).toEqual({ robots: { index: false, follow: true } });
  });
});
