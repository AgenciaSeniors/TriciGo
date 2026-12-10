import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { unstable_cache } from 'next/cache';
import type { BlogPost } from '@tricigo/api';

// Server-side blog reads for the SSR blog pages. We deliberately build a fresh
// anon client here (same pattern as app/sitemap.ts) instead of reusing
// `blogService` from @tricigo/api: that service holds a browser-oriented
// singleton (`getSupabaseClient()`), whereas these run inside React Server
// Components / generateStaticParams. Every helper is best-effort — on missing
// env or a query error it returns an empty/null result so the build and ISR
// revalidation never crash (the page falls back to a not-found state).

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

function getClient() {
  if (!supabaseUrl || !supabaseAnonKey) return null;
  return createClient(supabaseUrl, supabaseAnonKey);
}

export async function getPublishedPostsServer(limit = 50): Promise<BlogPost[]> {
  const supabase = getClient();
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('blog_posts')
      .select('*')
      .eq('is_published', true)
      .order('published_at', { ascending: false })
      .limit(limit);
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

/**
 * Every published post, newest first, with only the columns the index shows
 * (no body). The index searches and paginates this list in memory. 1000 is the
 * most rows PostgREST returns in one request.
 */
export async function getPublishedPostListServer(): Promise<BlogListItem[]> {
  const supabase = getClient();
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('blog_posts')
      .select('id, slug, title_es, excerpt_es, cover_image_url, published_at')
      .eq('is_published', true)
      .order('published_at', { ascending: false })
      .limit(1000);
    if (error) return [];
    return (data ?? []) as BlogListItem[];
  } catch {
    return [];
  }
}

export async function getPostBySlugServer(slug: string): Promise<BlogPost | null> {
  const supabase = getClient();
  if (!supabase) return null;
  try {
    const { data, error } = await supabase
      .from('blog_posts')
      .select('*')
      .eq('slug', slug)
      .eq('is_published', true)
      .maybeSingle();
    if (error) return null;
    return (data as BlogPost | null) ?? null;
  } catch {
    return null;
  }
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
