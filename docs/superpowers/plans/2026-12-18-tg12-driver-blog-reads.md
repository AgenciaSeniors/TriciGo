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
