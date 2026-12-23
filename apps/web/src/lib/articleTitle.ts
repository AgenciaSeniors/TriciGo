/** The title of a post. One published without a title takes the words of its address (TG-452). */
export function articleTitle(post: { title_es: string | null; slug: string }): string {
  const title = post.title_es?.trim();
  if (title) return title;
  const words = post.slug.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
