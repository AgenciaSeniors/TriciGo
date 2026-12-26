// ============================================================
// What a request for a blog address answers, from end to end, TG-16.
//
// One read decides, in src/middleware.ts, and the page shows what that read
// found. When the page read again on its own, the two could disagree: a post
// unpublished in between answered 404 with an empty <body>, and the route cache
// kept that 404 for an hour, also after the post was published.
//
// Each visit here runs the middleware and then the page, the way Next does. The
// real Supabase client runs; only the network is fake. What the server sends is
// checked on a production build, not here.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { NextRequest, type NextFetchEvent } from 'next/server';
import { getRewrittenUrl, unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { BLOG_PAGE_SIZE } from '../lib/blogPagination';

const incoming = vi.hoisted(() => ({ headers: new Headers() }));
const sanitizer = vi.hoisted(() => ({ calls: 0 }));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: async () => incoming.headers }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/lib/sanitize', async (original) => {
  const { sanitizeHtml } = await original<typeof import('../lib/sanitize')>();
  return {
    sanitizeHtml: (dirty: string) => {
      sanitizer.calls++;
      return sanitizeHtml(dirty);
    },
  };
});
vi.mock('next/og', () => ({
  ImageResponse: class {
    constructor(public element: React.ReactElement) {}
  },
}));

const HOUR = 60 * 60 * 1000;

const post = (slug: string, title = `Título de ${slug}`) => ({
  id: `id-${slug}`,
  slug,
  title_es: title,
  excerpt_es: 'Resumen.',
  body_es: `<p>Cuerpo de ${slug}</p>`,
  cover_image_url: null,
  is_published: true,
  published_at: '2026-11-01T15:00:00Z',
  updated_at: '2026-11-02T15:00:00Z',
});
const manyPosts = (n: number) => Array.from({ length: n }, (_, i) => post(`post-${i + 1}`));

const unavailable = async () => new Response('upstream connect error', { status: 503 });
const offline = async () => {
  throw new TypeError('fetch failed');
};

/** The published posts, a failure if there is one, and what happens right after the next read. */
const backend = {
  posts: [] as ReturnType<typeof post>[],
  failure: null as null | (() => Promise<Response>),
  afterNextRead: null as null | (() => void),
};

async function answerQuery(input: unknown): Promise<Response> {
  if (backend.failure) return backend.failure();
  const slug = new URL(String(input)).searchParams.get('slug');
  const rows = backend.posts.filter((p) => slug === null || slug === `eq.${p.slug}`);
  const response = new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
  backend.afterNextRead?.();
  backend.afterNextRead = null;
  return response;
}

// What the client router sends when somebody follows a link.
const RSC = { rsc: '1', 'next-router-state-tree': '%5B%22%22%5D' };

interface Answer {
  /** 'empty 404' is a notFound() in the page: right status, no message and no links in the HTML. */
  is: 'page' | 'complete 404' | 'empty 404' | 'error';
  html: string;
  cacheControl: string | null;
}

async function visit(path: string, headers: Record<string, string> = {}): Promise<Answer> {
  const url = `http://localhost:3003${path}`;
  const { middleware, config } = await import('../middleware');
  incoming.headers = new Headers(headers);
  let cacheControl: string | null = null;

  if (unstable_doesMiddlewareMatch({ config, url, headers })) {
    const background: Promise<unknown>[] = [];
    const event = { waitUntil: (work: Promise<unknown>) => background.push(work) } as unknown as NextFetchEvent;
    const run = middleware as (request: NextRequest, event: NextFetchEvent) => Promise<Response>;
    const response = await run(new NextRequest(url, { headers }), event);
    await Promise.all(background);
    cacheControl = response.headers.get('cache-control');
    if (getRewrittenUrl(response as never) !== null) return { is: 'complete 404', html: '', cacheControl };
    // The request headers the page gets: these replace the ones that came in.
    const names = response.headers.get('x-middleware-override-headers');
    if (names !== null) {
      incoming.headers = new Headers(
        names.split(',').filter(Boolean).map((name): [string, string] => [name, response.headers.get(`x-middleware-request-${name}`) ?? '']),
      );
    }
  }

  const { pathname, searchParams } = new URL(url);
  const slug = pathname.split('/')[2];
  try {
    let html: string;
    if (slug) {
      const { default: Page, generateMetadata } = await import('../app/blog/[slug]/page');
      const props = { params: Promise.resolve({ slug: decodeURIComponent(slug) }) };
      await (generateMetadata as (p: typeof props) => Promise<unknown>)(props);
      html = renderToString(await (Page as (p: typeof props) => Promise<React.ReactElement>)(props));
    } else {
      const { default: Page } = await import('../app/blog/page');
      const pages = searchParams.getAll('page');
      const page = pages.length > 1 ? pages : pages[0];
      const queries = searchParams.getAll('q');
      const q = queries.length > 1 ? queries : queries[0];
      html = renderToString(await Page({ searchParams: Promise.resolve({ q, page }) }));
    }
    return { is: 'page', html, cacheControl };
  } catch (error) {
    const missing = (error as { digest?: string }).digest === 'NEXT_HTTP_ERROR_FALLBACK;404';
    return { is: missing ? 'empty 404' : 'error', html: '', cacheControl };
  }
}

beforeEach(() => {
  // A fresh server per test: it remembers the posts it has found.
  vi.resetModules();
  Object.assign(backend, { posts: [], failure: null, afterNextRead: null });
  vi.stubGlobal('fetch', answerQuery);
  vi.useFakeTimers({ toFake: ['Date'] });
  // The middleware logs why a read failed.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('/blog/<slug>', () => {
  it('shows a published post, with the posts to read next', async () => {
    backend.posts = manyPosts(6);
    const { is, html } = await visit('/blog/post-2');
    expect(is).toBe('page');
    expect(html).toContain('Cuerpo de post-2');
    expect([...html.matchAll(/<h3[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual(
      ['post-1', 'post-3', 'post-4'].map((slug) => `Título de ${slug}`),
    );
  });

  it('identifies the article and related links even with blank Spanish titles', async () => {
    backend.posts = [post('viaje-al-centro', '   '), post('pedir-un-auto', ''), post('otra-guia', '  ')];
    const { html } = await visit('/blog/viaje-al-centro');
    const root = document.createElement('div');
    root.innerHTML = html;
    const { generateMetadata } = await import('../app/blog/[slug]/page');
    const metadata = await generateMetadata();
    expect(root.querySelector('h1')?.textContent).toBe('Viaje al centro');
    expect(root.querySelector('nav span:last-child')?.textContent).toBe('Viaje al centro');
    expect(html).toContain('"headline":"Viaje al centro"');
    expect(metadata.title).toBe('Viaje al centro');
    expect(metadata.openGraph?.title).toBe('Viaje al centro');
    expect(metadata.twitter?.title).toBe('Viaje al centro');
    expect(metadata.alternates?.canonical).toBe('https://tricigo.com/blog/viaje-al-centro');
    expect(Array.from(root.querySelectorAll('h3'), (heading) => [
      heading.textContent, heading.closest('a')?.getAttribute('href'),
    ])).toEqual([['Pedir un auto', '/blog/pedir-un-auto'], ['Otra guia', '/blog/otra-guia']]);
  });

  it('answers the complete 404 for a post that does not exist', async () => {
    expect((await visit('/blog/no-existe')).is).toBe('complete 404');
  });

  // There is one read, and what it found is a true answer.
  it('never answers an empty 404 when the post is unpublished during the request', async () => {
    backend.posts = [post('un-post')];
    backend.afterNextRead = () => (backend.posts = []);
    const { is, html } = await visit('/blog/un-post');
    expect(is).toBe('page');
    expect(html).toContain('Cuerpo de un-post');
  });

  it('shows an unpublished post for an hour at most, and then the complete 404', async () => {
    backend.posts = [post('un-post')];
    await visit('/blog/un-post');
    backend.posts = [];
    vi.setSystemTime(Date.now() + HOUR / 2);
    expect((await visit('/blog/un-post')).is).toBe('page');
    vi.setSystemTime(Date.now() + HOUR / 2 + 1);
    expect((await visit('/blog/un-post')).is).toBe('complete 404');
  });

  it.each([
    ['the HTML', {}],
    ['a link of the site', RSC],
  ])('shows a post as soon as it is published, after a visit to %s found nothing', async (_name, headers) => {
    expect((await visit('/blog/un-post', headers)).is).toBe('complete 404');
    backend.posts = [post('un-post')];
    expect((await visit('/blog/un-post')).is).toBe('page');
  });

  // The route cache keeps a 404 like any other answer. Either export puts the
  // page back in it, and then one absence hides a post that is published later.
  it('is not kept in the route cache', async () => {
    const page = await import('../app/blog/[slug]/page');
    expect(Object.keys(page)).not.toContain('revalidate');
    expect(Object.keys(page)).not.toContain('generateStaticParams');
  });

  it.each([
    ['the backend answers 503', unavailable],
    ['there is no connection', offline],
  ])('fails, uncached, and does not say 404 when %s; recovers with it', async (_name, failure) => {
    backend.posts = [post('un-post')];
    backend.failure = failure;
    expect(await visit('/blog/un-post')).toMatchObject({ is: 'error', cacheControl: 'no-store' });
    expect(console.error).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/upstream connect error|fetch failed/) }));
    backend.failure = null;
    expect((await visit('/blog/un-post')).is).toBe('page');
  });

  it('fails when the read failed, and does not ask again and say 404', async () => {
    backend.failure = async () => {
      backend.failure = null;
      return unavailable();
    };
    expect((await visit('/blog/un-post')).is).toBe('error');
  });

  it('keeps showing a visited post while the backend is down, for as long as it takes', async () => {
    backend.posts = [post('un-post')];
    await visit('/blog/un-post');
    backend.failure = unavailable;
    for (const later of [1, HOUR, 24 * HOUR]) {
      vi.setSystemTime(Date.now() + later);
      expect((await visit('/blog/un-post')).html).toContain('Cuerpo de un-post');
    }
    backend.failure = null;
    backend.posts = [];
    vi.setSystemTime(Date.now() + HOUR);
    expect((await visit('/blog/un-post')).is).toBe('complete 404');
  });

  // generateStaticParams() used to render them all in the build.
  it('can show every post once the blog has had one visit, also with the backend down', async () => {
    backend.posts = manyPosts(6);
    await visit('/blog');
    backend.failure = unavailable;
    const { html } = await visit('/blog/post-5');
    expect(html).toContain('Cuerpo de post-5');
    expect(html).toContain('Título de post-1');
  });

  // The page renders on every visit, and the sanitizer (DOMPurify on jsdom) is
  // slow and gets slower with each call.
  it('cleans the HTML of a post once, and again when it changes', async () => {
    backend.posts = [{ ...post('un-post'), body_es: '<p>Uno</p><script>alert(1)</script>' }];
    sanitizer.calls = 0;
    for (let i = 0; i < 3; i++) expect((await visit('/blog/un-post')).html).toContain('<p>Uno</p></div>');
    expect(sanitizer.calls).toBe(1);
    backend.posts = [{ ...post('un-post'), body_es: '<p>Dos</p><script>alert(1)</script>' }];
    vi.setSystemTime(Date.now() + HOUR);
    expect((await visit('/blog/un-post')).html).toContain('<p>Dos</p></div>');
    expect(sanitizer.calls).toBe(2);
  });

  it('does not show what a client says the post is', async () => {
    const { BLOG_VIEW_HEADER, encodeBlogView } = await import('../lib/blogView');
    const forged = encodeBlogView({ post: post('un-post', 'Falso'), related: [] } as never);
    expect((await visit('/blog/un-post', { [BLOG_VIEW_HEADER]: forged })).is).toBe('complete 404');
    backend.failure = unavailable;
    expect((await visit('/blog/un-post', { [BLOG_VIEW_HEADER]: forged })).is).toBe('error');
    expect((await visit('/blog?page=2', { [BLOG_VIEW_HEADER]: forged })).is).toBe('error');
  });
});

describe('the share image of a post', () => {
  async function card(slug: string): Promise<string> {
    const { default: BlogOgImage } = await import('../app/blog/[slug]/opengraph-image');
    const image = (await BlogOgImage({ params: Promise.resolve({ slug }) })) as unknown as { element: React.ReactElement };
    return renderToString(image.element);
  }

  it('names a published article with a whitespace-only title on the share card', async () => {
    backend.posts = [post('viajar-en-moto', '  ')];
    expect(await card('viajar-en-moto')).toContain('Viajar en moto');
  });

  it('has the title of the post, or the generic one when the read fails', async () => {
    backend.posts = [post('un-post')];
    expect(await card('un-post')).toContain('Título de un-post');
    backend.failure = unavailable;
    expect(await card('un-post')).toContain('Blog de TriciGo');
  });
});

describe('/blog?page=', () => {
  it('shows a page that exists, and the complete 404 past the last one', async () => {
    backend.posts = manyPosts(BLOG_PAGE_SIZE + 1);
    expect((await visit('/blog?page=2')).html).toContain(`Título de post-${BLOG_PAGE_SIZE + 1}`);
    expect((await visit('/blog?page=3')).is).toBe('complete 404');
    expect((await visit('/blog?page=1&page=2')).is).toBe('complete 404');
  });

  it('never answers an empty 404 when the last page goes away during the request', async () => {
    backend.posts = manyPosts(BLOG_PAGE_SIZE + 1);
    backend.afterNextRead = () => (backend.posts = manyPosts(BLOG_PAGE_SIZE));
    const { is, html } = await visit('/blog?page=2');
    expect(is).toBe('page');
    expect(html).toContain(`Título de post-${BLOG_PAGE_SIZE + 1}`);
  });

  // next.config.ts lets the browser keep /blog for an hour, whatever the status.
  it('has the browser keep neither a missing page nor a failure', async () => {
    expect(await visit('/blog?page=2')).toMatchObject({ is: 'complete 404', cacheControl: 'no-store' });
    backend.posts = manyPosts(BLOG_PAGE_SIZE + 1);
    expect(await visit('/blog?page=2')).toMatchObject({ is: 'page', cacheControl: null });
    backend.failure = unavailable;
    expect(await visit('/blog?page=2')).toMatchObject({ is: 'error', cacheControl: 'no-store' });
  });

  it('a read that starts to fail during the request does not break the page', async () => {
    backend.posts = manyPosts(BLOG_PAGE_SIZE + 1);
    backend.afterNextRead = () => (backend.failure = unavailable);
    expect((await visit('/blog?page=2')).is).toBe('page');
  });

  it.each([
    ['/blog', unavailable],
    ['/blog?q=viaje', offline],
  ] as const)('keeps %s usable without reporting a failed read as empty', async (path, failure) => {
    backend.failure = failure;
    const { is, html } = await visit(path);
    expect(is).toBe('page');
    expect(html).toContain('No se pudo cargar la información');
    expect(html).toContain('Reintentar');
    expect(html).not.toMatch(/Sin publicaciones|No encontramos publicaciones/);
    expect(html).not.toContain('upstream connect error');
    if (path.includes('?')) expect(html).toContain('value="viaje"');

    backend.posts = [post('viaje')];
    backend.failure = null;
    const recovered = await visit(path);
    expect(recovered.html).toContain('Título de viaje');
    expect(recovered.html).not.toContain('Reintentar');
  });

  it('still distinguishes an empty feed from a search without matches', async () => {
    const feed = await visit('/blog');
    expect(feed.html).toContain('Sin publicaciones aún');
    expect(feed.html).not.toContain('Reintentar');
    backend.posts = [post('viaje')];
    const search = await visit('/blog?q=avion');
    expect(search.html).toContain('No encontramos publicaciones');
    expect(search.html).not.toContain('Reintentar');
  });

  it('uses the first query throughout the index, as the middleware does', async () => {
    backend.posts = [...manyPosts(BLOG_PAGE_SIZE + 1), post('otra')];
    const first = await visit('/blog?q=%20post%20&q=otra');
    expect(first.html).toContain('value="post"');
    expect(first.html).toContain('href="/blog?q=post&amp;page=2"');
    const second = await visit('/blog?q=post&q=otra&page=2');
    expect(second.html).toContain(`Título de post-${BLOG_PAGE_SIZE + 1}`);
    expect(second.html).not.toContain('Título de otra');
    expect(second.html).toContain('href="/blog?q=post"');
  });

  it('treats a repeated search with a blank first value as an unfiltered visit', async () => {
    backend.posts = [post('viaje')];
    const { html } = await visit('/blog?q=&q=otra');
    expect(html).toContain('Título de viaje');
    expect(html).toContain('value=""');
  });

  // The page shows with a 200 when its list could not be read, and the /blog
  // header of next.config.ts would let the browser keep it for an hour (TG-361).
  it('has the browser keep neither a failed first page nor a failed search', async () => {
    backend.failure = unavailable;
    for (const path of ['/blog', '/blog?q=moto']) {
      const answer = await visit(path);
      expect(answer, path).toMatchObject({ is: 'page', cacheControl: 'no-store' });
      expect(answer.html, path).toContain('Reintentar');
    }
    backend.failure = offline;
    const offlineAnswer = await visit('/blog');
    expect(offlineAnswer).toMatchObject({ is: 'page', cacheControl: 'no-store' });
    expect(offlineAnswer.html).toContain('Reintentar');
  });

  it('reads the list of a good first page once, and leaves its caching to next.config.ts', async () => {
    backend.posts = manyPosts(3);
    const reads = vi.fn(answerQuery);
    vi.stubGlobal('fetch', reads);
    for (const path of ['/blog', '/blog?q=post']) {
      const answer = await visit(path);
      expect(answer, path).toMatchObject({ is: 'page', cacheControl: null });
      expect(answer.html, path).toContain('Título de post-1');
    }
    // The list of each visit, plus the copy of every post after the first one.
    const lists = reads.mock.calls.filter(([url]) => new URL(String(url)).searchParams.get('select') !== '*');
    expect(lists).toHaveLength(2);
  });
});
