# TG-15 · Review reads in the admin panel

## Scope

Section 8, following the role and moderation action checks in #1556.
Exercise the existing /reviews page without changing visibility, feature
status or permissions. Use a real Supabase client over synthetic HTTP
and no signed-in sessions. Keep all requests read-only.

1. Check a full last page and a page with a successor. Change the star
   filter on a later page. Check the comment shown as well as the query.
2. Combine Havana calendar boundaries and rating. Clear dates and keep
   the rating. Delay the embedded tag request and change the filter.
3. Fail a filtered read, then retry. Separately compare the summary and
   list when a statistics request fails or hits the configured row cap.
4. Prove regression sensitivity in a disposable copy. Run the related
   screens, the admin suite, lint, types and the PR checks. Report any
   confirmed product gaps with a reproduction outside the passing suite.

## Evidence

Linux, 2026-12-18 12:49 UTC, f2cdfe01. The jsdom checks use
`@tricigo/screen-test`. A separate offline Chromium 156 replay mounted
the actual page at 1366 × 870 with synthetic role input, the Spanish
catalog, the UI permission helper, local panel styles and a Supabase
client with an in-memory fetch. It omitted the authenticated shell.
No external requests or writes. The 24 browser observations below are
six cases for each of marketing, operator, admin and super_admin.

| Synthetic response | Total | Average | Today |
| --- | ---: | ---: | ---: |
| All rows | 2000 | 3.0 | 2000 |
| Only the five-star half | 2000 | 5.0 | 2000 |
| Only the one-star half | 2000 | 1.0 | 2000 |
| Total count fails | 0 | — | 2000 |
| Today count fails | 2000 | 3.0 | 0 |
| Confirmed empty collection | 0 | — | 0 |

### TG-206

[Partial average](https://edua56621636.atlassian.net/browse/TG-206).
Create 1,000 one-star and 1,000 five-star ratings. Keep the exact total
and limit the unpaged rating response to 1,000, as configured locally
in `supabase/config.toml`. In `apps/admin/src/app/reviews/page.tsx`,
`fetchStats` averages only the returned rows. Reversing which half the
response contains changes the answer. The global average should be
3.0. The production row cap and data distribution were not inspected.

![Synthetic five-star half of a mixed collection](2026-12-18-tg15-review-reads-cap.png)

### TG-207

[False zero](https://edua56621636.atlassian.net/browse/TG-207).
Fail one of the HEAD reads with HTTP 400 while allowing the list and
the other count through. The page discards the error, then turns a
null count into zero. The list remains usable. An unavailable count
should remain distinct from a successful empty result.

![Synthetic count failure with today's reviews visible](2026-12-18-tg15-review-reads-count.png)

## Verification commands for the reviewer

Run in a disposable checkout with the admin dependencies installed.

```sh
pnpm --filter @tricigo/admin exec vitest run reviewReads.screen moderationRoles.screen
pnpm --filter @tricigo/admin exec vitest run
pnpm --filter @tricigo/admin check-types
pnpm --filter @tricigo/admin exec eslint --config ../../tools/lint-rules.config.mjs src/screens/__tests__/reviewReads.screen.test.tsx
pnpm check:i18n
```

Observed 18/18 focused and 860/860 admin tests. Type check, file lint
and i18n passed. In a disposable copy, four tests failed after breaking
page reset, the upper date boundary, the guard after tag loading and
the retry filter. Two more failed when replacing the average with a
sum and a confirmed zero with one. Each group ran on a separate copy
of the original page. Restore the page before running the probes below.

To reproduce the open failures, copy
`apps/admin/src/screens/__tests__/reviewReads.screen.test.tsx` to
`statsProbe.screen.test.tsx` beside it and append this block. Run
`pnpm --filter @tricigo/admin exec vitest run statsProbe.screen -t 'summary integrity'`.
The complete case passed. Both partial reads and both failed counts
failed their assertions. These probes are outside the passing suite.

```tsx
it.each(['complete', 'first', 'last', 'count', 'today'] as const)(
  'checks summary integrity: %s', async mode => {
    const rows = Array.from({ length: 2000 }, (_, i) =>
      review(i, i < 1000 ? 5 : 1, new Date().toISOString()));
    serve(backend, 'reviews', rows, (req, matches) => {
      const q = params(req);
      if (req.method === 'HEAD' && !q.has('rating')) {
        if (mode === (q.has('created_at') ? 'today' : 'count')) {
          return new Response(null, { status: 400 });
        }
      }
      if (q.get('select')?.split(',')[0] === 'rating' && req.method === 'GET') {
        const ratings = matches.map(({ rating }) => ({ rating }));
        if (mode === 'first') return json(ratings.slice(0, 1000));
        if (mode === 'last') return json(ratings.slice(-1000));
      }
    });
    await open();
    await waitFor(() => expect(screenText()).toContain('Reseña '));
    await flush();
    const summary = screenText();
    if (mode === 'count' || mode === 'today') {
      const key = mode === 'count' ? 'reviews.kpi_total' : 'reviews.kpi_today';
      expect(summary).not.toContain(tr(key, { ns: 'admin' }) + '0');
    } else {
      expect(summary).toContain(tr('reviews.kpi_average', { ns: 'admin' }) + '3.0');
    }
  },
);
```

## Implementation proposed for independent review

1. Extend the same test file with the probes. Check an explicit
   unavailable state, recovery, a late response from the previous
   attempt and an incomplete set of counts. Retain the empty control.
2. In the existing reviews page, separate list and summary loading.
   Keep the exact total and today's Havana boundary. Replace the unbounded
   rating download with exact HEAD counts per star (1–5, enforced by
   `00001_initial_schema.sql`). Compute a weighted mean only if every
   bucket is present and their sum equals the total. Skip this work for
   a confirmed empty collection. Never present a sample as the whole.
3. Respect errors and missing counts individually. Preserve valid
   indicators and the list. Show unavailable values and a retry action
   using the panel catalog in Spanish, English and Portuguese. Protect
   retries with the request guard. Test that an earlier reply cannot
   replace the latest result. Do not send requests on list filter changes.
4. Check the extra HEAD request cost with slow responses. Independent
   counts are not a single database snapshot. If the counts disagree,
   offer retry. Any future server aggregate needs a separate review.
   Keep existing permissions and moderation actions. No new RPC, grants,
   database changes or production writes are proposed.
5. The page calls caseOpsService, so require the money and access plan
   review before implementation, and code review afterward. Repeat
   the commands above and check all four roles with authorized QA
   accounts in an isolated environment before closing the findings.

## Compatibility after TG-143

The 0fd088a5 page reads the two embedded account flags when computing
statistics. The old fixture has neither flag, so both ratings disappear
from the aggregate and the global-average case sees a dash. Give both
parties a non-test flag on ordinary rows. Keep the expectation at 3.0.
Check the effect of removing each embedded field independently in a
temporary copy. The partial-response probe must target the rating
projection even when it includes the account joins. Verify that the
complete case passes and the four original failure probes still fail.
Leave the shared paging fixture and the page unchanged.

On the combined tree with 0fd088a5, all 28 cases in reviewReads,
moderationRoles and panelMetrics passed. Omitting either embedded
account flag independently made the global-average check fail again.
The complete probe passed and both partial responses and both failed
counts still reproduced the open issues. The shared test log preserves
both original review rows and all existing entries from master.
