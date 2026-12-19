// ============================================================
// How the middleware reads the blog, TG-16.
//
// It decides whether a blog address exists and hands what it read to the page.
// blogRequest.test.tsx checks what a visitor gets; this checks what it costs:
// which requests it runs on, what it asks the backend for, and how long it
// waits for it.
//
// The real Supabase client runs here; only the network is fake.
// ============================================================

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, type NextFetchEvent } from 'next/server';
import { getRewrittenUrl, unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { BLOG_PAGE_SIZE } from '../lib/blogPagination';

vi.mock('server-only', () => ({}));

const network = vi.fn<(url: string) => Promise<Response>>();
/** The signal of each request, when it has one. */
const signals: (AbortSignal | null | undefined)[] = [];

const rows = (data: unknown[]) => async () =>
  new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
const hangs = () => new Promise<Response>(() => {});
const posts = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `id-${i}`,
    slug: `post-${i}`,
    title_es: i === 0 ? 'Pedir una moto' : `Post ${i}`,
    excerpt_es: 'Resumen',
  }));

// A fresh copy per test: the middleware remembers the posts it has found.
let load: () => Promise<typeof import('../middleware')>;

interface Answer {
  /** 'missing': a path with no route. 'page': the page, with what was read. 'nothing': the page, without. */
  to: 'missing' | 'page' | 'nothing';
  cacheControl: string | null;
}

async function ask(path: string): Promise<Answer> {
  const { middleware } = await load();
  // The copy of every post is read in the background: it must not delay the answer.
  const event = { waitUntil: () => {} } as unknown as NextFetchEvent;
  const response = await middleware(new NextRequest(`http://localhost:3003${path}`), event);
  const cacheControl = response.headers.get('cache-control');
  const rewritten = getRewrittenUrl(response);
  if (rewritten === null) {
    expect(response.headers.get('x-middleware-next')).toBe('1');
    const { BLOG_VIEW_HEADER } = await import('../lib/blogView');
    return { to: response.headers.has(`x-middleware-request-${BLOG_VIEW_HEADER}`) ? 'page' : 'nothing', cacheControl };
  }
  const url = new URL(rewritten);
  // Same origin, so Next resolves it itself, and in a private folder name (_), which can never be a route.
  expect(url.origin).toBe('http://localhost:3003');
  expect(url.pathname).toMatch(/^\/_(?!next|not-found)/);
  expect(existsSync(resolve(__dirname, `../app${url.pathname}`))).toBe(false);
  return { to: 'missing', cacheControl };
}

/** The slugs asked for, one per read of a single post. */
const slugsRead = () =>
  network.mock.calls.map(([url]) => new URL(url).searchParams.get('slug')).filter((slug) => slug !== null);

/** How many times the list of the index was read (the one with the columns it shows). */
const listsRead = () => network.mock.calls.filter(([url]) => new URL(url).searchParams.get('select') !== '*').length;

beforeEach(() => {
  vi.resetModules();
  load = () => import('../middleware');
  network.mockReset();
  signals.length = 0;
  vi.stubGlobal('fetch', (input: unknown, init?: RequestInit) => {
    signals.push(init?.signal);
    return network(String(input));
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('/blog/<slug>', () => {
  it('asks for a published post with that slug', async () => {
    network.mockImplementation(rows([]));
    expect((await ask('/blog/no-existe')).to).toBe('missing');
    const url = new URL(network.mock.calls[0]![0]);
    expect(url.searchParams.get('slug')).toBe('eq.no-existe');
    expect(url.searchParams.get('is_published')).toBe('eq.true');
  });

  it('reads a post once, and a missing one every time: it may have been published since', async () => {
    network.mockImplementation(rows([]));
    expect((await ask('/blog/post-0')).to).toBe('missing');
    network.mockImplementation(rows(posts(1)));
    expect((await ask('/blog/post-0')).to).toBe('page');
    expect((await ask('/blog/post-0')).to).toBe('page');
    expect(slugsRead()).toEqual(['eq.post-0', 'eq.post-0']);
  });

  it('reads an encoded slug the way Next does', async () => {
    network.mockImplementation(rows(posts(1)));
    expect((await ask('/blog/post%2D0')).to).toBe('page');
    expect(slugsRead()).toEqual(['eq.post-0']);
  });

  it('waits 10 s for a backend that hangs', async () => {
    vi.useFakeTimers();
    network.mockImplementation(hangs);
    const answer = ask('/blog/post-0');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await answer).toEqual({ to: 'nothing', cacheControl: 'no-store' });
    expect(console.error).toHaveBeenCalledWith(expect.objectContaining({ message: 'Blog read timed out' }));
    expect(signals[0]?.aborted, 'the request is let go').toBe(true);
  });

  it('shows the post without the related ones when those hang for 3 s', async () => {
    vi.useFakeTimers();
    network.mockImplementation(async (url) => (new URL(url).searchParams.has('slug') ? rows(posts(1))() : hangs()));
    const answer = ask('/blog/post-0');
    await vi.advanceTimersByTimeAsync(2900);
    expect(signals[1]?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect((await answer).to).toBe('page');
    expect(signals[1]?.aborted, 'the request is let go').toBe(true);
  });

  // A server that has just started spends seconds loading its pages. Nothing is
  // received meanwhile, and then every timer that was due runs at once.
  it('does not take the time the server itself was busy for a backend that hangs', async () => {
    let now = 0;
    let timers: { run: () => void; at: number }[] = [];
    vi.stubGlobal('setTimeout', (run: () => void, ms = 0) => timers.push({ run, at: now + ms }));
    vi.stubGlobal('clearTimeout', () => {});
    const busyFor = async (ms: number) => {
      now += ms;
      const due = timers.filter((t) => t.at <= now);
      timers = timers.filter((t) => t.at > now);
      for (const { run } of due.sort((a, b) => a.at - b.at)) run();
      await new Promise(setImmediate);
    };
    network.mockImplementation(async () => {
      for (const _step of ['connect', 'headers', 'body']) await new Promise<void>((next) => setTimeout(next, 10));
      return rows(posts(1))();
    });

    const answer = ask('/blog/post-0');
    await vi.waitFor(() => expect(timers.length).toBeGreaterThan(1), { timeout: 5000 });
    await busyFor(30_000);
    for (let i = 0; i < 20; i++) await busyFor(10);
    expect((await answer).to).toBe('page');
  });

  it('shows the last copy when it hangs for 3 s, and only waits for it once a minute', async () => {
    vi.useFakeTimers();
    network.mockImplementation(rows(posts(1)));
    await ask('/blog/post-0');
    network.mockImplementation(hangs);
    vi.setSystemTime(Date.now() + 60 * 60 * 1000);
    const answer = ask('/blog/post-0');
    await vi.advanceTimersByTimeAsync(3000);
    expect((await answer).to).toBe('page');

    const reads = slugsRead().length;
    vi.setSystemTime(Date.now() + 59_000);
    expect((await ask('/blog/post-0')).to).toBe('page');
    expect(slugsRead()).toHaveLength(reads);
  });
});

// Two reads of a post that overlap can end in any order, and the older one could
// stay for an hour: after a 404, the post that had been taken down came back.
describe('one read of a post at a time', () => {
  const RELATED = '4';
  const EVERY_POST = '100';
  type Held = { limit: string | null; until: Promise<void> };
  /** What is published now, and the requests the test holds back, before the backend reads or with its answer. */
  const blog = { published: posts(1), before: null as Held | null, after: null as Held | null, singleFails: false };
  beforeEach(() => {
    blog.published = posts(1);
    blog.before = null;
    blog.after = null;
    blog.singleFails = false;
    network.mockImplementation(async (url) => {
      const query = new URL(url).searchParams;
      const slug = query.get('slug');
      const limit = slug ? null : query.get('limit');
      const { before, after } = blog;
      if (before?.limit === limit) await before.until;
      if (slug && blog.singleFails) return new Response('upstream connect error', { status: 503 });
      const response = await rows(blog.published.filter((p) => slug === null || slug === `eq.${p.slug}`))();
      if (after?.limit === limit) await after.until;
      return response;
    });
  });

  /** Holds the next requests with that limit (null: of a single post). Returns the function that lets them go. */
  function hold(when: 'before' | 'after', limit: string | null): () => void {
    let release!: () => void;
    blog[when] = { limit, until: new Promise((resolve) => { release = resolve; }) };
    return release;
  }
  const asked = (limit: string) =>
    vi.waitFor(() => expect(network.mock.calls.some(([url]) => new URL(url).searchParams.get('limit') === limit)).toBe(true));
  /** Long enough for a visit to ask the backend, if it is going to. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

  async function title() {
    const { middleware } = await load();
    const { BLOG_VIEW_HEADER } = await import('../lib/blogView');
    const response = await middleware(new NextRequest('http://localhost:3003/blog/post-0'), { waitUntil: () => {} } as unknown as NextFetchEvent);
    const view = decodeURIComponent(response.headers.get(`x-middleware-request-${BLOG_VIEW_HEADER}`)!);
    return (JSON.parse(view) as { post: { title_es: string } }).post.title_es;
  }

  // Cross-review pr1337-r3, TG16-CACHE-ORDER: the second visit read the post and
  // was still at the related ones when the first one found it gone.
  it('a post that answered 404 does not come back until it is published again', async () => {
    const letTheFirstRead = hold('before', null);
    const first = ask('/blog/post-0');
    await vi.waitFor(() => expect(slugsRead()).toHaveLength(1));
    blog.before = null;
    const letTheSecondEnd = hold('after', RELATED);
    const second = ask('/blog/post-0');
    await settle();
    blog.published = [];
    letTheFirstRead();
    expect((await first).to).toBe('missing');
    letTheSecondEnd();
    await second;

    expect((await ask('/blog/post-0')).to).toBe('missing');
    blog.published = posts(1);
    expect((await ask('/blog/post-0')).to).toBe('page');
  });

  it('the visits that come while a post is read wait for that read', async () => {
    const release = hold('after', RELATED);
    const visits = [ask('/blog/post-0')];
    await asked(RELATED);
    visits.push(ask('/blog/post-0'), ask('/blog/post%2D0'));
    await settle();
    expect(slugsRead()).toEqual(['eq.post-0']);
    release();
    expect((await Promise.all(visits)).map((answer) => answer.to)).toEqual(['page', 'page', 'page']);
  });

  it('a post does not wait for another one', async () => {
    blog.published = posts(2);
    const release = hold('before', null);
    const first = ask('/blog/post-0');
    await vi.waitFor(() => expect(slugsRead()).toHaveLength(1));
    blog.before = null;
    expect((await ask('/blog/post-1')).to).toBe('page');
    release();
    expect((await first).to).toBe('page');
  });

  it('two visits at once show the same text, and so does the next one', async () => {
    const release = hold('after', RELATED);
    const visits = [title()];
    await asked(RELATED);
    blog.after = null;
    blog.published = [{ ...posts(1)[0]!, title_es: 'Corregido' }];
    visits.push(title());
    await settle();
    release();
    const [first, second] = await Promise.all(visits);
    expect(await title()).toBe(second);
    expect(second).toBe(first);
  });

  it('after a read that failed, the next visit reads again', async () => {
    network.mockImplementationOnce(async () => new Response('upstream connect error', { status: 503 }));
    expect((await ask('/blog/post-0')).to).toBe('nothing');
    expect((await ask('/blog/post-0')).to).toBe('page');
    expect(slugsRead()).toHaveLength(2);
  });

  describe('the copy of every post', () => {
    it('does not bring back a post that a visit found missing meanwhile', async () => {
      const release = hold('after', EVERY_POST);
      await ask('/blog');
      await asked(EVERY_POST);
      blog.published = [];
      expect((await ask('/blog/post-0')).to).toBe('missing');
      release();
      await settle();

      expect((await ask('/blog/post-0')).to).toBe('missing');
    });

    it('nor one that a visit from before the copy found missing', async () => {
      const letTheVisitRead = hold('before', null);
      const visit = ask('/blog/post-0');
      await vi.waitFor(() => expect(slugsRead()).toHaveLength(1));
      const release = hold('after', EVERY_POST);
      await ask('/blog');
      await asked(EVERY_POST);
      blog.published = [];
      letTheVisitRead();
      expect((await visit).to).toBe('missing');
      release();
      await settle();

      expect((await ask('/blog/post-0')).to).toBe('missing');
    });

    it('does not replace what a visit read meanwhile', async () => {
      const release = hold('after', EVERY_POST);
      await ask('/blog');
      await asked(EVERY_POST);
      blog.published = [{ ...posts(1)[0]!, title_es: 'Corregido' }];
      expect(await title()).toBe('Corregido');
      release();
      await settle();

      expect(await title()).toBe('Corregido');
    });

    // Cross-review pr1337-r3, round 2: the copy left out every post a visit was
    // reading, also when that read then failed.
    it('is what a visit in progress shows when its read fails', async () => {
      const letTheVisitRead = hold('before', null);
      await ask('/blog');
      const visit = ask('/blog/post-0');
      await vi.waitFor(() => expect(slugsRead()).toHaveLength(1));
      await asked(EVERY_POST);
      await settle();
      blog.singleFails = true;
      letTheVisitRead();

      expect((await visit).to).toBe('page');
      expect((await ask('/blog/post-0')).to).toBe('page');
      expect(slugsRead()).toHaveLength(1);
    });

    it('has the post of a visit whose read failed before the copy ended', async () => {
      const release = hold('after', EVERY_POST);
      await ask('/blog');
      await asked(EVERY_POST);
      blog.singleFails = true;
      expect((await ask('/blog/post-0')).to).toBe('nothing');
      release();
      await settle();

      expect((await ask('/blog/post-0')).to).toBe('page');
      expect(slugsRead()).toHaveLength(1);
    });

    it('does not bring back a post found missing when a later visit fails', async () => {
      const release = hold('after', EVERY_POST);
      await ask('/blog');
      await asked(EVERY_POST);
      blog.published = [];
      expect((await ask('/blog/post-0')).to).toBe('missing');
      const letTheVisitRead = hold('before', null);
      const visit = ask('/blog/post-0');
      await vi.waitFor(() => expect(slugsRead()).toHaveLength(2));
      release();
      await settle();
      blog.singleFails = true;
      letTheVisitRead();
      expect((await visit).to).toBe('nothing');

      blog.singleFails = false;
      expect((await ask('/blog/post-0')).to).toBe('missing');
      blog.published = posts(1);
      expect((await ask('/blog/post-0')).to).toBe('page');
    });

    it('does not show a text that the visit in progress then replaces', async () => {
      const letTheVisitEnd = hold('after', RELATED);
      const visit = title();
      await asked(RELATED);
      blog.published = [{ ...posts(1)[0]!, title_es: 'Corregido' }];
      await ask('/blog');
      await asked(EVERY_POST);
      await settle();
      const meanwhile = title();
      await settle();
      letTheVisitEnd();
      expect(await meanwhile).toBe(await visit);
      expect(await title()).toBe(await visit);
    });
  });
});

describe('the copy of every post', () => {
  // /blog?page=0 is a first answer that reads nothing: only the copy reads.
  it.each([
    ['before', 1000, 3000],
    ['after', 4950, 5000],
  ])('ends the wait for a post that hangs when it arrives %s those 3 s', async (_when, arrives, ends) => {
    vi.useFakeTimers();
    network.mockImplementation(async (url) => {
      if (new URL(url).searchParams.has('slug')) return hangs();
      await new Promise((next) => setTimeout(next, arrives));
      return rows(posts(1))();
    });
    await ask('/blog?page=0');
    let to: string | undefined;
    const visit = ask('/blog/post-0').then((answer) => { to = answer.to; });
    await vi.advanceTimersByTimeAsync(ends - 100);
    expect(to).toBeUndefined();
    await vi.advanceTimersByTimeAsync(100);
    expect(to).toBe('page');
    await visit;
  });

  const copiesRead = () => network.mock.calls.filter(([url]) => new URL(url).searchParams.get('limit') === '100').length;

  it('is tried again by the next visit when the backend does not answer in 10 s', async () => {
    vi.useFakeTimers();
    network.mockImplementation(hangs);
    await ask('/blog?page=0');
    await vi.advanceTimersByTimeAsync(9000);
    await ask('/blog?page=0');
    expect(copiesRead()).toBe(1);
    expect(signals.at(-1)?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1000);
    expect(signals.at(-1)?.aborted, 'the request is let go').toBe(true);
    network.mockImplementation(rows(posts(2)));
    await ask('/blog?page=0');
    await vi.advanceTimersByTimeAsync(0);
    expect(copiesRead()).toBe(2);
    network.mockImplementation(hangs);
    expect((await ask('/blog/post-1')).to).toBe('page');
  });
});

describe('/blog?page=', () => {
  // Page 1 always exists, but the browser must not keep it when its list could
  // not be read: only this file can say so in the answer (TG-361).
  it('reads page 1 once and hands it to the page', async () => {
    network.mockImplementation(rows(posts(1)));
    for (const path of ['/blog', '/blog?page=', '/blog?page=1', '/blog?q=nada']) {
      expect(await ask(path), path).toEqual({ to: 'page', cacheControl: null });
    }
    expect(listsRead()).toBe(4);
  });

  it('has the browser keep neither page 1 nor its search when the list read fails', async () => {
    network.mockImplementation(async () => new Response('upstream connect error', { status: 503 }));
    for (const path of ['/blog', '/blog?page=1', '/blog?q=moto']) {
      expect(await ask(path), path).toEqual({ to: 'nothing', cacheControl: 'no-store' });
    }
  });

  it('is missing for a page number that is not one, without reading the list', async () => {
    network.mockImplementation(rows(posts(1)));
    for (const path of ['/blog?page=0', '/blog?page=abc', '/blog?page=02', '/blog?page=1&page=2']) {
      expect((await ask(path)).to, path).toBe('missing');
    }
    expect(listsRead()).toBe(0);
  });

  it('counts the pages of the search, not of the whole blog', async () => {
    network.mockImplementation(rows(posts(BLOG_PAGE_SIZE + 1)));
    expect((await ask('/blog?q=post&page=2')).to).toBe('missing');
    expect((await ask('/blog?q=resumen&page=2')).to).toBe('page');
  });

  // R3 (TG-128 review round 1): the bodies are read only to search them.
  it('reads the list without the bodies when there is no search', async () => {
    network.mockImplementation(rows(posts(BLOG_PAGE_SIZE + 1)));
    for (const path of ['/blog', '/blog?q=%20', '/blog?page=2', '/blog?q=%20&page=2']) {
      expect((await ask(path)).to, path).toBe('page');
    }
    const selects = network.mock.calls.map(([url]) => new URL(url).searchParams.get('select') ?? '');
    expect(selects.filter((s) => s !== '*').length).toBeGreaterThan(0);
    for (const s of selects.filter((s) => s !== '*')) expect(s).not.toContain('body_es');
  });

  it('reads the bodies for a search, and finds a word that is only in a body', async () => {
    const withBodies = posts(BLOG_PAGE_SIZE * 2).map((p, i) => ({ ...p, body_es: i < BLOG_PAGE_SIZE + 1 ? 'Paga en efectivo.' : 'Nada.' }));
    network.mockImplementation(rows(withBodies));
    expect((await ask('/blog?q=efectivo&page=2')).to).toBe('page');
    const selects = network.mock.calls.map(([url]) => new URL(url).searchParams.get('select') ?? '');
    expect(selects.some((s) => s.includes('body_es'))).toBe(true);
  });

  it('searches every post for page 1, and does not hand the bodies to the page', async () => {
    const withBodies = posts(BLOG_PAGE_SIZE * 2).map((p, i) => ({ ...p, body_es: i === 20 ? 'Paga en efectivo.' : 'Nada.' }));
    network.mockImplementation(rows(withBodies));
    const { middleware } = await load();
    const { BLOG_VIEW_HEADER } = await import('../lib/blogView');
    const response = await middleware(new NextRequest('http://localhost:3003/blog?q=efectivo'), { waitUntil: () => {} } as unknown as NextFetchEvent);
    const view = JSON.parse(decodeURIComponent(response.headers.get(`x-middleware-request-${BLOG_VIEW_HEADER}`)!));
    expect(view.items.map((p: { slug: string }) => p.slug)).toEqual(['post-20']);
    expect(JSON.stringify(view)).not.toContain('efectivo');
  });

  it('waits 10 s for a backend that hangs', async () => {
    vi.useFakeTimers();
    network.mockImplementation(hangs);
    const answer = ask('/blog?page=2');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await answer).toEqual({ to: 'nothing', cacheControl: 'no-store' });
    expect(signals[0]?.aborted, 'the request is let go').toBe(true);
  });
});

describe('what it runs on', () => {
  const matches = async (url: string, headers?: Record<string, string>) =>
    unstable_doesMiddlewareMatch({ config: (await load()).config, url, headers });

  it('the blog index and the posts', async () => {
    expect(await matches('/blog')).toBe(true);
    expect(await matches('/blog?page=2')).toBe(true);
    expect(await matches('/blog/un-post')).toBe(true);
  });

  // It is also what removes a forged BLOG_VIEW_HEADER, so no header may skip it.
  it('the requests of the client router too', async () => {
    const router = { rsc: '1', 'next-router-prefetch': '1', purpose: 'prefetch' };
    expect(await matches('/blog', router)).toBe(true);
    expect(await matches('/blog/un-post', router)).toBe(true);
  });

  it('nothing else: every request it runs on can cost a read', async () => {
    for (const url of ['/', '/book', '/transporte/la-habana', '/blog/un-post/opengraph-image-abc', '/_next/static/a.js']) {
      expect(await matches(url), url).toBe(false);
    }
  });
});
