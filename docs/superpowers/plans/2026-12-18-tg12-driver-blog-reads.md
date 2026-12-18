# TG-12 · Driver profile blog reads

Start with cc2c5d23. The driver screen asks for the twenty most recent
published posts. Test this route separately from the rider's paged feed.

1. Use synthetic HTTP responses with the real driver screen, translations
   and blog service. Compare an empty page with HTTP 503 on the first read
   and during refresh. Exercise retry, focus and manual refresh.
2. Hold an older response, complete a new read first, then deliver the
   held success or failure. Record the visible title, retry control and
   presence of articles. Check the request filters and order.
3. If reproduced, make the error recoverable, retain confirmed posts on
   failure and guard the displayed result against obsolete responses.
   Preserve the post reader, supported content languages, layout, API
   contract and twenty-post limit. Keep all service and CMS code intact.
4. Verify the original failures on the fixed screen, run the full driver
   suite, type checking, lint, translation parity and PR validation.
   The test harness cannot confirm native gestures or a real device.

## Results

On the original route five of seven checks failed. The two controls were
a genuine empty response and an obsolete failed read after a successful
refresh. At the same checkpoints on the updated route all seven passed.

![Original and corrected blog states](2026-12-18-tg12-driver-blog-reads.png)

The comparison renders captured screen DOM offline. The first row shows
the state after an HTTP 503. The second shows the state after the initial
request finally resolved with post 1, after a newer request had returned
post 2. Refresh uses the actual callback passed to the screen. Router
focus is simulated. All requests are synthetic.

From apps/driver, run
`../../node_modules/.bin/vitest run driverBlogReads.screen --maxWorkers=1`.
The package suite passed 1,653 tests in 179 files. Type checking and
translation parity passed. Lint reported 31 warnings outside these files.

## Device follow-up

Check first entry while offline, retry after reconnecting, pull down
while a request is delayed, then leave and return after a post changes.
Verify the refresh indicator clears and that opening an article and
returning to the list still work. No device run was performed here.
