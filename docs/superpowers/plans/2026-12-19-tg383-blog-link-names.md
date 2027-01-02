# TG-383 · Named links in the blog index

[Reservation](https://edua56621636.atlassian.net/browse/TG-383?focusedCommentId=13177) · [TG-14, point 1](https://edua56621636.atlassian.net/browse/TG-14?focusedCommentId=13178)

## Plan

1. Render the public index with two synthetic posts, with and without a cover image. Tab from the search button and inspect each focused link in Chromium's accessibility tree. Confirm whether a role query can locate the link by the visible heading.
2. Add a failing server-render regression to `blogPagination.test.tsx`. Include a search on a later page, a missing cover and title fallback cases. Preserve each target and pagination link.
3. Explicitly name each post link with its displayed title. In a malformed entry without a usable title, fall back to the excerpt or slug. Preserve the existing article, heading, images and layout. Do not change blog reads, query parsing, caching, metadata, the detail route or the surrounding navigation.
4. Run `pnpm exec vitest run blogPagination` before and after the change, then run the related web tests, type checks, targeted lint and translation parity. Repeat the keyboard and browser checks with both saved and system themes at mobile and desktop widths, including enlarged text.

## Reproduction and result

On the base `5f505512`, the focused anchors in Chromium 156 had empty accessible names. Each anchor contained an article with its own heading, but the link name did not include the heading. Both new assertions failed alongside 27 passing controls. With the change, 110 tests passed across eight suites. Web TypeScript, targeted ESLint and translation parity passed.

The isolated Linux browser check used the real server-rendered index, Next links and images, local assets and two synthetic posts supplied in place of the middleware read. From the search button, press Tab twice and Shift+Tab. Check the focused link's name in the accessibility tree at each step. Verify that a role query with the exact visible title resolves to one link.

| Focused link | Before | After |
| --- | --- | --- |
| `/blog/viaje` with a cover, summary and date | Empty | Cómo pedir un viaje |
| `/blog/ayuda` with a fallback logo, summary and no date | Empty | Centro de ayuda |

Both cases reproduced and then passed across 12 combinations of light and dark themes from either system or saved preferences at 360px (16px and 32px root size) and 1366px (16px root size). The same links stayed in keyboard order. No horizontal overflow appeared.

[Mobile, system light](tg383/360-16-light-system.png) and [desktop, saved dark](tg383/1366-16-dark-saved.png) show the first focused link. These two capture pairs were byte-identical, so each is stored once. Four other pairs differed by 2–8 pixels in the search controls or at the viewport edge. The evidence for the fix is the change in the accessibility tree.

A browser accessibility tree does not establish what a screen reader on a real device announces. Integrated navigation, voice output and physical device checks are still open.
