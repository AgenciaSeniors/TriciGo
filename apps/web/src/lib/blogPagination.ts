// Blog index pagination (TG-16, gap 10). Pure helpers, so they are tested
// without Supabase or Next (src/__tests__/blogPagination.test.tsx).

import { visibleText } from './textBlocks';

/** Posts per index page. */
export const BLOG_PAGE_SIZE = 12;

/**
 * The page asked for in ?page=. Missing or empty is page 1. Anything that is
 * not a plain positive whole number ("0", "02", "2.5", "abc", or the parameter
 * twice) is null, and the page answers 404, so each page has a single address.
 */
export function parseBlogPage(raw: string | string[] | undefined): number | null {
  if (raw === undefined || raw === '') return 1;
  if (typeof raw !== 'string' || !/^[1-9]\d{0,5}$/.test(raw)) return null;
  return Number(raw);
}

/** Lowercase and without accents, so "como" finds "Cómo" (TG-128, F83). */
export function normalizeSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
}

interface SearchablePost {
  title_es: string | null;
  excerpt_es: string | null;
  body_es?: string | null;
}

/**
 * The posts whose title, excerpt or body has every word of the search, in any
 * order, with or without accents. An empty search is every post.
 */
export function searchBlogPosts<T extends SearchablePost>(posts: T[], query: string): T[] {
  const words = normalizeSearchText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return posts;
  return posts.filter((p) => {
    // The body as the reader sees it: without tags, hidden content or entities.
    const text = normalizeSearchText(`${p.title_es ?? ''} ${p.excerpt_es ?? ''} ${visibleText(p.body_es ?? '')}`);
    return words.every((w) => text.includes(w));
  });
}

/** Whether the index has to read the bodies: only to search them (R3, TG-128 review). */
export function blogSearchNeedsBody(query: string): boolean {
  return normalizeSearchText(query).trim() !== '';
}

/** The posts of the index without their body: it is only read to search. */
export function withoutBody<T extends { body_es?: string | null }>(posts: T[]): Omit<T, 'body_es'>[] {
  return posts.map(({ body_es: _body, ...rest }) => rest);
}

export interface BlogPageSlice<T> {
  items: T[];
  page: number;
  pages: number;
}

/** The items of one page, or null when the page is past the last one. Page 1 always exists. */
export function blogPageSlice<T>(items: T[], page: number, size = BLOG_PAGE_SIZE): BlogPageSlice<T> | null {
  const pages = Math.max(1, Math.ceil(items.length / size));
  if (page < 1 || page > pages) return null;
  return { items: items.slice((page - 1) * size, page * size), page, pages };
}

/** Link to a page of the index, keeping the search. Page 1 is /blog. */
export function blogPageHref(page: number, query = ''): string {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (page > 1) params.set('page', String(page));
  const search = params.toString();
  return search ? `/blog?${search}` : '/blog';
}
