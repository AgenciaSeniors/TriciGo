// Blog index pagination (TG-16, gap 10). Pure helpers, so they are tested
// without Supabase or Next (src/__tests__/blogPagination.test.tsx).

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

/** The posts whose title or excerpt contains the search. An empty search is every post. */
export function searchBlogPosts<T extends { title_es: string | null; excerpt_es: string | null }>(
  posts: T[],
  query: string,
): T[] {
  const text = query.trim().toLowerCase();
  if (!text) return posts;
  return posts.filter((p) => `${p.title_es ?? ''} ${p.excerpt_es ?? ''}`.toLowerCase().includes(text));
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
