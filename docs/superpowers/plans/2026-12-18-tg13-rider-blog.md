# TG-13 item 12 — Recovering the rider's Blog in Profile

## Plan

Start at `87c81bfd`. Both Profile menus open the [native blog](../../../apps/client/app/profile/blog.tsx). The [published-post reader](../../../packages/api/src/services/blog.service.ts) throws on a failed request and returns an array on success. The screen currently logs errors and can present an unavailable list as an empty one.

1. Reproduce the first-read failure and compare it with a successful empty read. Capture simulated GET parameters and visible results. Check the next page, refresh and retry paths while retaining articles already shown.
2. Register confirmed findings under TG-13. Keep any fix local to this screen. Reuse the existing translated load error, retry action and list components. An older page must not override a newer refresh. A failed page must be retried at the same offset.
3. Verify against the original screen and the changed screen. Run the full rider suite, types, lint, translation parity and the PR gate. Retest on a device separately.

The screen, service and test paths classify outside the sensitive review areas. Only fictional posts and intercepted responses are in scope. No publishing, account operation, service change, live request, header redesign, content or translation edits.

## Local reproduction

Run the [screen tests](../../../apps/client/src/screens/__tests__/riderBlogReads.screen.test.tsx) from the repository root.

```sh
pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 riderBlogReads.screen
```

The harness mounts the screen with the real published-post reader. It serves fictional responses for GET requests to `/rest/v1/blog_posts`, records query parameters and invokes the list callbacks directly. It checks rendered Spanish text and Retry actions. The harness cannot verify native gestures or the physical scroll position.

### TG-226 — A failed read looks empty

1. Return HTTP 503 on opening Profile → Blog. At `0e7486a7`, the rider sees “No hay publicaciones aún” with no way to retry. A successful empty response should be the only path to that message.
2. Return 503 again on retry, then a published article. Each attempt should start at offset 0. A successful retry with an empty array should remove the error.
3. Return ten articles, then fail the next page. Scroll to the end again before tapping Retry. The ten articles should stay visible. The next request should wait for the tap and use offset 10.
4. Fail a pull-to-refresh on a populated list. The cached rows should remain available until a successful retry replaces them.

### TG-227 — An obsolete or repeated page changes the list

1. Return ten articles, hold the next response, then trigger the end of the list twice. At `0e7486a7` the recorded offsets are `[0, 10, 10]`. Expect `[0, 10]`.
2. Hold page two, refresh from the top and return a new list. Finish the held request with an older article or a 503. Only the refreshed article should remain, without an obsolete retry action.
3. Shift the second page by one article to simulate a new publication between requests. Article 10 should appear once and article 11 should appear below it. The existing `appendNewById` helper handles the overlap.
4. With two full pages loaded, simulate focus returning and a new leading article. Expect one request for 20 rows from offset 0. The next page should start at offset 20.

## Device retest

Use the test build on Android and iOS with a controlled feed. Record the device, build, round ID and screenshots in the QA log.

1. Open Profile → Blog offline. Restore connectivity and tap Retry. Repeat at the end of the first page and while pulling to refresh. Compare with a successful empty feed.
2. Delay page two. Scroll to the end twice, then refresh before the delayed request finishes. Confirm the stale response cannot add rows or replace the current result with an error.
3. Scroll through two pages, leave and return. Check the list still covers the loaded range and the next scroll continues without visible duplicates. Repeat after backgrounding the app.

## Results

- Against the original screen, six of eight tests failed and two passed. The first change passed all eight.
- With the two extra cases, the intermediate change passed eight of ten. The refocus request only asked for ten rows, and article 10 appeared twice across the shifted page boundary.
- The proposed fix passed all ten. These are local screen results. Native confirmation remains open.
