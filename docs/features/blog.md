# Public blog readers

Both mobile profiles open `/profile/blog`. The driver About page also
links there. The list comes from `blogService.getPublishedPosts` on
`blog_posts`, filtered by `is_published` and ordered by descending
`published_at`. There is no separate visibility switch.

- The rider list asks for ten rows at a time and loads more on scroll.
  The driver asks for the first twenty. Both support pull to refresh.
- Selecting a card opens its body in a sheet using the fetched row.
  An app language of `en` selects the English title, excerpt and body.
  Other locales, including Portuguese, use Spanish. In the driver app a
  field left blank in that language shows the other one; the rider app
  leaves it blank. Both columns must be checked when
  [publishing](panel-posts.md).
- The web index at `/blog` searches in Spanish. It keeps the query in
  `q` when paging. A card links to `/blog/[slug]`, where a published
  post is required. Changing a slug can break existing links.

The original table predates the tracked migration for publication
notifications, 00381. The notification fields do not gate public reads.
On mobile, a failed read shows the common retry action. Refresh failures
can leave earlier posts visible. The rider retries a failed continuation
at the bottom of the list, without discarding the pages already loaded.
Only a successful empty response should show the empty state. Verify the
web index separately with a failed list request and an empty response.

The rider reader falls back field by field: a title, excerpt or body that
is blank in the preferred language shows the other one, in the card and in
the sheet (TG-409). A summary that is blank in both leaves no empty line.
