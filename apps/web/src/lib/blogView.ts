import { headers } from 'next/headers';
import type { BlogPost } from '@tricigo/api';
import type { BlogListItem } from './blog-server';
import type { BlogPageSlice } from './blogPagination';

// What src/middleware.ts found for a blog address, on its way to the page that
// shows it (TG-16). The middleware and the page cannot share memory, and Next
// passes data from one to the other in the request headers. They never leave
// the server process, so the size limits of a proxy do not apply.

/** A post and the ones its "Sigue leyendo" block links to. */
export interface BlogPostView {
  post: BlogPost;
  related: Pick<BlogPost, 'id' | 'slug' | 'title_es'>[];
}

/** One page of the index (page 1 included since TG-361). */
export type BlogIndexView = BlogPageSlice<BlogListItem>;

export const BLOG_VIEW_HEADER = 'x-tricigo-blog-view';

/** A header takes Latin-1 only, and the posts have more than that. */
export function encodeBlogView(view: BlogPostView | BlogIndexView): string {
  return encodeURIComponent(JSON.stringify(view));
}

/**
 * What the middleware found. Throws when it handed nothing over: its read
 * failed, so nobody knows whether the address exists, and the answer is an
 * error (500), not a 404.
 */
export async function readBlogView<T extends BlogPostView | BlogIndexView>(): Promise<T> {
  const view = (await headers()).get(BLOG_VIEW_HEADER);
  if (!view) throw new Error('Blog read failed: src/middleware.ts has nothing for this page');
  return JSON.parse(decodeURIComponent(view)) as T;
}
