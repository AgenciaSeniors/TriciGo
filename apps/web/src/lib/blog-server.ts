import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { unstable_cache } from 'next/cache';
import type { BlogPost } from '@tricigo/api';

// Server-side blog reads for the SSR blog pages. We deliberately build a fresh
// anon client here (same pattern as app/sitemap.ts) instead of reusing
// `blogService` from @tricigo/api: that service holds a browser-oriented
// singleton (`getSupabaseClient()`), whereas these run inside React Server
// Components / generateStaticParams.
//
// The reads that decide whether a page exists throw when they fail (missing
// env, a query error, no connection). "The query failed" is not "there is no
// post": returned as null, it made a published article answer 404 (TG-16).
// src/middleware.ts does not remember a failure, and keeps showing the last
// copy of a post that it had already read.
// getPublishedPostsServer decides nothing, so it stays best-effort.
// `signal` ends a read that nobody waits for any more.

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

function getClient() {
  if (!supabaseUrl || !supabaseAnonKey) return null;
  return createClient(supabaseUrl, supabaseAnonKey);
}

function getClientOrThrow() {
  const supabase = getClient();
  if (!supabase) throw new Error('Blog read failed: the Supabase URL or key is missing');
  return supabase;
}

/** The published posts, newest first, or [] when the read fails or `signal` ends it. */
export async function getPublishedPostsServer(limit = 50, signal = new AbortController().signal): Promise<BlogPost[]> {
  const supabase = getClient();
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('blog_posts')
      .select('*')
      .eq('is_published', true)
      .order('published_at', { ascending: false })
      .limit(limit)
      .abortSignal(signal);
    if (error) return [];
    return (data ?? []) as BlogPost[];
  } catch {
    return [];
  }
}

/** What the blog index shows of a post. */
export type BlogListItem = Pick<
  BlogPost,
  'id' | 'slug' | 'title_es' | 'excerpt_es' | 'cover_image_url' | 'published_at'
>;

/** A post as the index reads it: with its body only when it searches (TG-128). */
export type BlogSearchItem = BlogListItem & Partial<Pick<BlogPost, 'body_es'>>;

/**
 * Every published post, newest first, with the columns the index shows. With
 * `withBody`, also the body, which a search reads: browsing the index without
 * a search never downloads the bodies (R3, TG-128 review). The index searches
 * and paginates this list in memory and drops the bodies before showing it.
 * 1000 is the most rows PostgREST returns in one request. Throws when the read
 * fails.
 */
export async function getPublishedPostListServer(
  signal = new AbortController().signal,
  withBody = false,
): Promise<BlogSearchItem[]> {
  const { data, error } = await getClientOrThrow()
    .from('blog_posts')
    .select(
      withBody
        ? 'id, slug, title_es, excerpt_es, cover_image_url, published_at, body_es'
        : 'id, slug, title_es, excerpt_es, cover_image_url, published_at',
    )
    .eq('is_published', true)
    .order('published_at', { ascending: false })
    .limit(1000)
    .abortSignal(signal);
  if (error) throw new Error(`Blog read failed: ${error.message}`);
  // The column list is one of two literals, which the select parser does not type.
  return (data ?? []) as unknown as BlogSearchItem[];
}

/** The published post, or null when there is none. Throws when the read fails. */
export async function getPostBySlugServer(slug: string, signal = new AbortController().signal): Promise<BlogPost | null> {
  const { data, error } = await getClientOrThrow()
    .from('blog_posts')
    .select('*')
    .eq('slug', slug)
    .eq('is_published', true)
    .abortSignal(signal)
    .maybeSingle();
  if (error) throw new Error(`Blog read failed: ${error.message}`);
  return data as BlogPost | null;
}

// The slugs of the published posts, shared by every page that links to the
// blog. Cached for an hour across requests and pages: the /transporte,
// service, airport and /uber-cuba pages render dozens of links between them.
// A failed read throws so that it is not cached; the caller hides the links.
const cachedPublishedSlugs = unstable_cache(
  async (): Promise<string[]> => {
    const supabase = getClient();
    if (!supabase) throw new Error('blog: no Supabase env');
    const { data, error } = await supabase
      .from('blog_posts')
      .select('slug')
      .eq('is_published', true)
      .limit(1000);
    if (error) throw error;
    return (data ?? []).map((row) => row.slug as string);
  },
  ['published-blog-slugs'],
  { revalidate: 3600 },
);

/** The slugs of the published posts, or none if they could not be read. */
export async function getPublishedSlugsServer(): Promise<string[]> {
  try {
    return await cachedPublishedSlugs();
  } catch {
    return [];
  }
}
