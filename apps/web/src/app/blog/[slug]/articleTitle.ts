/** A published post and its related links always carry the public slug. */
export function articleTitle(post: { title_es: string | null; slug: string }): string {
  const title = post.title_es?.trim();
  if (title) return title;
  const words = post.slug.replace(/[-_]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : post.slug;
}
