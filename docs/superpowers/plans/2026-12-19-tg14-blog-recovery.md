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
