# Public blog readers

Both apps draw the body with `ArticleBody` (`@tricigo/ui/ArticleBody`),
which reads it with `parseArticleBody` (`@tricigo/utils/articleBody`).
A body can be plain text, Markdown or HTML, also mixed: titles, bold,
italic, lists, quotes, links, images and tables become native text.
What it does not know loses its signs or tags and keeps its words, and
nothing in a body can run. A link opens only `https://`. A path of the
site opens on tricigo.com, or inside the rider app when the home
announcements already open it (`articleLink`). Images load only by
`https://`. A link with a `%` that cannot be decoded is plain text. A table
with only a header shows it, and an empty cell keeps its place. Every value has
the name of its column before it, the first one too. Text after a list inside an
item is still of that item. The web page shares the rules for titles and lists in plain
text (`@tricigo/utils/textBlocks`), and shows quotes, italic and images
only from HTML.

Both mobile profiles open `/profile/blog`. The driver About page also
links there. The list comes from `blogService.getPublishedPosts` on
`blog_posts`, filtered by `is_published` and ordered by descending
`published_at`. There is no separate visibility switch.

- The rider list asks for ten rows at a time and loads more on scroll.
  The driver asks for the first twenty. Both support pull to refresh.
- Selecting a card opens its body in a sheet using the fetched row.
  An app language of `en` selects the English title, excerpt and body.
  Other locales, including Portuguese, use Spanish. In both apps a title,
  excerpt or body left blank in that language shows the other one, in the
  card and in the sheet (TG-409, TG-411); in the rider app, a summary that
  is blank in both leaves no empty line. Both columns must be checked when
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
