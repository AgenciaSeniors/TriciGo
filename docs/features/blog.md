# Public blog readers

Both mobile profiles open `/profile/blog`. The driver About page also
links there. The list comes from `blogService.getPublishedPosts` on
`blog_posts`, filtered by `is_published` and ordered by descending
`published_at`. There is no separate visibility switch.

- The rider list asks for ten rows at a time and loads more on scroll.
  The driver asks for the first twenty. Both support pull to refresh.
- Selecting a card opens its body in a sheet using the fetched row.
  An app language of `en` selects the English title, excerpt and body.
  Other locales, including Portuguese, use Spanish. Both columns must
  be checked when [publishing](panel-posts.md).
- The web index at `/blog` searches in Spanish. It keeps the query in
  `q` when paging. A card links to `/blog/[slug]`, where a published
  post is required. Changing a slug can break existing links.

The original table predates the tracked migration for publication
notifications, 00381. The notification fields do not gate public reads.
A failed list read can look like an empty list. Check loading and retry
with synthetic responses before concluding that no posts exist.
