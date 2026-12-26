# The blog posts inside the apps, with their format

The rider and driver apps showed `blog_posts.body_*` as it is written: `**`, `##`, `[text](url)` and tags.

- **What the table holds.** 15 posts on 2026-12-23. The 3 published ones are plain text with numbered steps;
  11 drafts are HTML. Both have to be read.
- **One reader for the two apps**, in `packages/utils`: a body becomes blocks of plain text. No library: the
  reader is about 450 lines of TypeScript, nothing native. A Markdown library would not read the HTML drafts, and
  a WebView would run what is inside.
- **The rules for titles and lists of plain text are the web's.** `textBlocks.ts` moves to `packages/utils`
  and the web imports it from there, without a change in what it does.
- **Nothing runs.** A script, a style or a frame goes with its content; a tag never reaches the screen.
- **Tables are read by rows**, with the name of the column before each value: a phone has no room for columns.

Not verified against the text of the real posts: reading them again needed an approval nobody could give at that
hour. The tests use the opening of a published guide, and made-up HTML with what the web's sanitizer allows.
