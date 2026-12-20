# TG-427 · Keep article tables in the reading column

[TG-14, item 1](https://edua56621636.atlassian.net/browse/TG-14?focusedCommentId=13688) · [TG-427](https://edua56621636.atlassian.net/browse/TG-427?focusedCommentId=13697)

## Scope and plan

At `757db753`, the article renders authored HTML within a column that already allows long words to wrap. A table with an explicit width can still extend past the article and increase the page width. The local reproduction uses three short, wrappable columns. No live articles are needed.

1. Exercise the article stylesheet in offline Chromium with both a width attribute and an inline width. Keep a smaller table, an automatic table and an unrelated table as controls.
2. Bound the preferred table width only inside the article body. Preserve native table layout, cell content, small widths and the surrounding page. No changes to HTML handling, service calls, routing, translations or global styles.
3. Repeat with rendered article HTML, the web font, system and saved themes, narrow and desktop windows, and larger type. Check for clipped cells and horizontal page scroll. Retest on devices as part of the web round.

This addresses an authored width on a table whose contents can fit. A wide table with many columns, a forced minimum width or non-wrapping content may need a separate design.

## Verification commands for the reviewer

Run at the repository root with dependencies and a Playwright browser installed. Set `CHROMIUM_EXECUTABLE_PATH` to use a local Chromium.

```sh
node --test scripts/qa/blog-table-width.test.mjs
(cd apps/web && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 blogPostBody blogPostTitle blogPagination blogRequest untranslatedText)
```

## Local results · 2026-12-20

- Chromium 156 reproduced six failures before the rule. Both kinds of 960px table extended past the column at each viewport. The smaller, automatic and unrelated table checks passed. All 13 cases and the parent test passed with the change. The five web suites passed all 67 tests.
- A separate local check used the render helper from `blogPostBody.test.tsx`, with a synthetic `/blog/como-pedir` article, the real article and global styles and local Montserrat. The Next image and link components were stubbed. The table had headings Salida, Llegada and Zona and one row with 08:30, 10:00 and Centro. The four widths were the two 960px declarations above, a 180px attribute and no width.
- The four table variants were measured in system light and dark and with each opposite saved theme. Window and root font pairs were 360 × 800 at 16px and 32px, 320 × 640 at 32px, and 1366 × 850 at 16px and 32px. Before the fix, 24 of 80 documents required horizontal scrolling and 40 tables exceeded their column. Afterwards neither issue occurred. All cells fit and all 40 smaller and automatic table measurements were unchanged.
- Repeating the same 80 measurements with the article page from [#1814](https://github.com/AgenciaSeniors/TriciGo/pull/1814) at `6c67fd00` gave identical fixed results. The check did not load production data or exercise a full navigation or a physical device.

## Table at 360 × 800 with 16px text

The 960px table now uses the available 324px. The page width changes from 978px to 360px. These are crops of the same rendered article.

| Theme | Before | After |
|---|---|---|
| Light | ![Only the first heading fits](../../qa/tg14/blog-tables/before-light.png) | ![All three headings fit](../../qa/tg14/blog-tables/after-light.png) |
| Dark | ![The last column is off screen](../../qa/tg14/blog-tables/before-dark.png) | ![All three columns are visible](../../qa/tg14/blog-tables/after-dark.png) |
