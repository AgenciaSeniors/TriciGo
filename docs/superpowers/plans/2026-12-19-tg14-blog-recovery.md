# Public blog index recovery (TG-317, TG-321)

The public index renders the first page on the server. The middleware decides
whether later pages exist and passes the selected posts to the index. Both
paths must interpret the same address the same way.

1. Exercise the real index with a stubbed HTTP 503 and a disconnected backend
   at `/blog` and `/blog?q=viaje`. Page one currently turns read errors into
   an empty array. Keep a failed read distinct from a successful empty result.
   Leave the search form available. Offer a keyboard-accessible reload of the
   same URL, including the query, using existing web translations. A reload
   should revalidate the document even when the browser cached the index.
2. Pass repeated `q` values as Next does. The metadata and page call `trim()`
   directly on an array. Select the first value in both, including a blank
   first value, matching the middleware's `URLSearchParams.get`. Check the
   first and later pages, search field, page links and indexing instructions.
3. Test failure, recovery and both genuine empty states. Exercise a keyboard
   retry in Chromium against local synthetic responses. Run focused tests,
   type checking, lint, translation parity and the PR gate. Leave browser
   checks on physical devices and the integrated site to the next QA round.

Only the public blog index changes. Keep successful reads, article pages,
CMS content, APIs, caching policy and middleware unchanged.

## Local evidence

Web 0.0.1 at `d9899c48`, 2026-12-19, 03:08 UTC. Chromium 156.0.8078.79 on
Linux, local HTTP fixture, synthetic content. No production reads.

### TG-317

1. Return HTTP 503 for the first index read. Repeat with a disconnected
   backend and the query `viaje`. The old page said the blog was empty or
   the search found no matches. Both are misleading when no data arrived.
2. With the fix, the alert and retry appear below the search. Tab to
   **Reintentar** and press Enter after restoring connectivity. The browser
   must request the same URL again and show the matching post.
3. Return a successful empty array or filter out all available posts. Verify
   the existing empty messages and absence of the retry button.

[Failed search before](../../qa/tg14/blog-recovery/before.png) ·
[Retry with keyboard focus](../../qa/tg14/blog-recovery/after.png)

### TG-321

1. Open `/blog?q=viaje&q=otro` and `/blog?q=&q=otro`. Next supplies arrays.
   On the baseline both the page and metadata throw while trimming them.
2. The first address must filter on `viaje` and tell search engines to skip
   indexing. The second must behave like the unfiltered index. Check links
   to the next page, including a repeated query on page two.

[Result after retrying the repeated query](../../qa/tg14/blog-recovery/recovered.png)

### Results and limits

The two request and pagination suites had five failing checks before the
fix. Rerun with `pnpm exec vitest run blogRequest blogPagination` from
`apps/web`. The request suite exercises middleware and page code with a
simulated backend. The pagination suite checks metadata separately.

The browser fixture used HTML from the actual page, the site's CSS and
font, a stubbed image component and the hydrated retry component. It
served the index with a one-hour cache lifetime. Across 360 px light,
320 px dark with doubled text and 1366 px dark, all six baseline visits
for the two single-query cases showed false empty states. The repeated
queries threw before producing HTML on the baseline. With the fix,
all 12 combinations produced a second document request with
`Cache-Control: max-age=0` on Enter. Each retained the original address,
showed the expected input and recovered the post without horizontal scroll.

Repeat on the integrated Next site, Android Chrome, iPhone Safari and Firefox.
