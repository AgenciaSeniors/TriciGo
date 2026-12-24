import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server';
import type { BlogPost } from '@tricigo/api';
import { getPostBySlugServer, getPublishedPostListServer, getPublishedPostsServer } from '@/lib/blog-server';
import { blogPageSlice, blogSearchNeedsBody, parseBlogPage, searchBlogPosts, withoutBody } from '@/lib/blogPagination';
import { BLOG_VIEW_HEADER, encodeBlogView, type BlogIndexView, type BlogPostView } from '@/lib/blogView';

// A blog address with nothing to show answers the whole 404 page (TG-16).
//
// A page cannot do that. Outside <Suspense>, notFound() makes the HTML render
// fail, and Next 15 then answers 404 with a fixed, empty <body>
// (getErrorRSCPayload in app-render): the message and its links only appear
// once JavaScript runs. Inside <Suspense> the HTML is there, but with a 200.
// A path with no route does get the complete app/not-found.tsx, with 404 and
// noindex, so an address that has nothing to show is sent to one.
//
// So only this file decides whether a post, or a page of the index after the
// first, exists. It reads the first page too, so that a failed read of its list
// can carry no-store (TG-361). It hands what it read to the page (lib/blogView.ts), and the
// page does not read again: a second read could find the post gone, with no way
// left to answer well. For the same reason the pages are not in the route
// cache, which keeps a 404 like any other answer. What is remembered is here,
// and only posts that were found.
//
// Pages with a fixed list of addresses need none of this: they export
// `dynamicParams = false` (see app/transporte).

// App Router never makes a route of a folder that starts with "_".
const NO_ROUTE = '/_missing';

// Supabase is 0.1 to 0.7 s away, so a post is read once an hour. While it
// cannot be read, the last copy stays up and the read is tried once a minute.
const POST_TTL_MS = 60 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const posts = new Map<string, { view: BlogPostView; until: number }>();

// One read of a post at a time: the visits that come meanwhile wait for it. Two
// that overlap can end in any order, and nothing in the answers says which one
// is older, so a post that had just answered 404 could come back for an hour.
const reads = new Map<string, Promise<BlogPostView | null>>();

// The copy of every post overlaps with the visits, and what a visit finds
// counts. While the copy lasts, `answered` has the posts that a visit found, or
// found missing: the copy leaves those alone. When it ends, the posts that a
// visit is still reading go to `spare`, which is only for a read that fails.
let answered: Set<string> | undefined;
const spare = new Map<string, BlogPostView>();

function keep(slug: string, view: BlogPostView, ms = POST_TTL_MS) {
  posts.set(slug, { view, until: Date.now() + ms });
}

// A backend that hangs must not hang the page: how long to wait for it when
// there is something else to show, and when there is not.
const SHORT_WAIT_MS = 3 * 1000;
const LONG_WAIT_MS = 10 * 1000;
const STEP_MS = 100;

async function within<T>(wait: number | (() => number), read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const request = new AbortController();
  // In steps, because a server that has just started is busy for seconds with
  // its pages. It receives nothing meanwhile, and a single timer would run out
  // with the answer already there. However long that takes, it is one step here.
  const timeout = async () => {
    const limit = typeof wait === 'number' ? () => wait : wait;
    for (let waited = 0; !request.signal.aborted && waited < limit(); waited += STEP_MS) {
      await new Promise((next) => setTimeout(next, STEP_MS));
    }
    throw new Error('Blog read timed out');
  };
  try {
    return await Promise.race([read(request.signal), timeout()]);
  } finally {
    // Nobody waits for it any more: during an outage the requests would pile up.
    request.abort();
  }
}

function toView(post: BlogPost, newest: BlogPost[]): BlogPostView {
  const related = newest.filter((p) => p.slug !== post.slug).slice(0, 3);
  return { post, related: related.map(({ id, slug, title_es }) => ({ id, slug, title_es })) };
}

async function readPost(slug: string): Promise<BlogPostView | null> {
  // Asked again at each step: the copy of every post can end during the wait.
  const lastCopy = () => spare.get(slug) ?? posts.get(slug)?.view;
  try {
    let post: BlogPost | null;
    try {
      post = await within(() => (lastCopy() ? SHORT_WAIT_MS : LONG_WAIT_MS), (signal) => getPostBySlugServer(slug, signal));
    } catch (error) {
      const copy = lastCopy();
      if (!copy) throw error;
      keep(slug, copy, RETRY_MS);
      return copy;
    }
    answered?.add(slug);
    if (!post) {
      posts.delete(slug);
      return null;
    }
    const newest = await within(SHORT_WAIT_MS, (signal) => getPublishedPostsServer(4, signal)).catch(() => []);
    const view = toView(post, newest);
    keep(slug, view);
    return view;
  } finally {
    // Here, in the same step as the outcome: the copy must not take a read that
    // has just failed for one in progress.
    reads.delete(slug);
    spare.delete(slug);
  }
}

/** The published post, or null when there is none. Throws when nobody knows. */
function findPost(slug: string): Promise<BlogPostView | null> {
  const copy = posts.get(slug);
  if (copy && copy.until > Date.now()) return Promise.resolve(copy.view);
  let read = reads.get(slug);
  if (!read) {
    read = readPost(slug);
    reads.set(slug, read);
  }
  return read;
}

// A server that has just started has no copies: an outage would leave it with
// no post to show. So after its first answer it reads them all. When it gets
// none (the read failed or took too long, or there are none yet), the next
// visit tries again.
let copied: Promise<void> | undefined;

async function copyEveryPost(): Promise<void> {
  const byVisits = (answered = new Set());
  const all = await within(LONG_WAIT_MS, (signal) => getPublishedPostsServer(100, signal)).catch(() => []);
  answered = undefined;
  if (all.length === 0) copied = undefined;
  for (const post of all) {
    if (byVisits.has(post.slug)) continue;
    const view = toView(post, all);
    if (reads.has(post.slug)) spare.set(post.slug, view);
    else keep(post.slug, view);
  }
}

/** A page of the index, or null when there is none (never for page 1). Throws when nobody knows. */
async function findIndexPage(page: number, query: string): Promise<BlogIndexView | null> {
  const all = await within(LONG_WAIT_MS, (signal) => getPublishedPostListServer(signal, blogSearchNeedsBody(query)));
  return blogPageSlice(withoutBody(searchBlogPosts(all, query)), page);
}

async function answer(request: NextRequest): Promise<NextResponse> {
  const { pathname, searchParams } = new URL(request.url);
  const slug = pathname.split('/')[2];
  const pages = searchParams.getAll('page');
  const page = parseBlogPage(pages.length > 1 ? pages : pages[0]);

  // The page believes this header, so it never carries what a client sent.
  const headers = new Headers(request.headers);
  headers.delete(BLOG_VIEW_HEADER);

  let view: BlogPostView | BlogIndexView | null = null;
  try {
    if (slug) view = await findPost(decodeURIComponent(slug));
    else if (page !== null) view = await findIndexPage(page, searchParams.get('q') ?? '');
  } catch (error) {
    // Nobody knows whether it exists. The page gets nothing: a post or a later
    // page fails with a 500, and page 1, which always exists, shows without
    // its list. Either way the browser must not keep the answer: next.config.ts
    // lets it keep /blog for an hour, and a 200 without the list would stay
    // up after the blog works again (TG-361). Hence page 1 is read here too.
    console.error(error);
    return NextResponse.next({ request: { headers }, headers: { 'Cache-Control': 'no-store' } });
  }

  if (!view) {
    const url = request.nextUrl.clone();
    url.pathname = NO_ROUTE;
    url.search = '';
    return NextResponse.rewrite(url, { headers: { 'Cache-Control': 'no-store' } });
  }
  headers.set(BLOG_VIEW_HEADER, encodeBlogView(view));
  return NextResponse.next({ request: { headers } });
}

export async function middleware(request: NextRequest, event: NextFetchEvent): Promise<NextResponse> {
  const response = await answer(request);
  event.waitUntil((copied ??= copyEveryPost()));
  return response;
}

// The client router's requests too: a page that this did not run for has
// nothing to show.
export const config = { matcher: ['/blog', '/blog/:slug'] };
