# TG-17 · Keyboard focus for blog pagination

Reproduce the reverse Tab path from the first footer link through both
pagination links on a middle page of the public blog. Use realistic long
titles and summaries, guest markup, the bundled font and the current theme
bootstrap. Vary text size independently of zoom and check system and saved
themes. Confirm both the navigation and the cards fit the viewport.

Add failing regressions. Give only the previous and next links enough
scroll clearance for the sticky header and focus ring, using the existing
Contact page pattern. Keep page destinations, data, metadata, card styles,
header, footer and global CSS untouched. Recheck the full path and verify
the metadata patch from PR #1928 still applies.

## Reproduction

Use an isolated local blog with at least 25 synthetic posts so that page 2
contains both links. Follow [web desktop QA](../../qa/web-desktop.md) for
the loopback address. From the repository root, run

```sh
pnpm --filter @tricigo/web exec vitest run blog
pnpm exec playwright test scripts/qa/web-blog-pagination-focus.spec.mjs --browser=chromium
```

At 360 × 800 with a 24px and then a 32px root, focus the first link in
the footer on `/blog?page=2`. Press Shift+Tab twice, then Tab. The links
should receive focus in order (next, previous, next). The entire focus
outline should stay between the bottom of the guest header and the bottom
of the viewport.

## Results

Both browser regressions and the server markup regression failed before
the fix and passed afterwards. The offline browser run used a static
server render of the real page, guest header, footer, bundled Montserrat
and theme bootstrap, with a synthetic page of twelve posts. Each card had
a long Spanish heading, summary and publication date. Neither documents
nor cards nor pagination overflowed horizontally.

| Root font | Focused link | Header bottom | Outline top before | Outline top after |
| --- | --- | ---: | ---: | ---: |
| 24px | Previous | 94.59px | 83.78px | 219.78px |
| 32px | Next | 125.80px | 76.36px | 268.36px |

At 32px the entire next link disappeared under the header. See the
[light and dark screenshots](../../qa/tg17/blog-pagination-focus) at
360 × 800. The matrix also checked 360 × 800 at 16px, 320 × 568 at
24/32px and 1366 × 850 at 16/24/32px. With each system theme and each
saved override, the three key presses produced 96 positions. Clipped
outlines fell from 8 to 0. Removing the two scroll margins gave identical
HTML. The overlapping files of #1928 passed `git apply --check`.
Hydrated Next.js and device checks remain open.
