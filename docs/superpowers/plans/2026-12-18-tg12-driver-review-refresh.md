# TG-12 · Driver reviews after returning to the profile

## Test plan

Exercise item 13 with the driver reviews screen, its current profile,
the review service and synthetic HTTP. Existing tests cover translated
tags. Check the selected driver, visible reviews, newest-first order,
first page size, real empty results, replacing the list and summary
on focus and recovery via the retry button. No review reports, live
accounts or server changes. Keep the existing screen and service intact.

Before editing, the route, auth store, tag component and review service
mapped to access. Read the general and access checklists. Any proposed
runtime fix needs independent review first.

1. Add controls that break when the request filters, replacement,
   summary refresh or retry are broken in a disposable copy.
2. Separately probe a failed read followed by successful focus and
   out-of-order focus reads. Compare the list with its summary.
3. Run driver tests, types, lint and locale checks. Record evidence
   and missing device checks separately from any fix.

## Observations on f2cdfe01

[Diagnostic output](2026-12-18-tg12-driver-review-refresh.png) from the
mounted screen in jsdom at 13:49 UTC. Both runs produced the same HTTP
counts and visible text. The first effect and initial focus each start
a read. Tests compare subsequent calls with the current count.

| Case | Observed after a successful read of two reviews |
| --- | --- |
| TG-217 earlier list succeeds last | Only the earlier comment is visible under the new count of two |
| TG-217 earlier list fails last | An error replaces the two visible comments |
| TG-217 earlier summary succeeds last | Both comments remain but the count falls to one |
| TG-218 refocus after a 503 | Both reads succeed but the original error still covers the screen |
| TG-218 retry after a 503 | The comments return while the earlier count of one stays visible |

In the retry control the summary was already current. The failing
retry case changes both the list and its total during the outage.
The tests say nothing about changes to persisted ratings, matching
or database permissions.

## Proposed correction after independent review

In `apps/driver/app/profile/reviews.tsx`, a successful fetch sets rows
and pagination but leaves the previous error in place. Only the retry
handler clears it. Retry requests a page without the summary. Focus,
mount and pull can all write results from earlier requests into the
same screen. The summary promise updates state unconditionally.

1. Promote the five failing probes to regression tests. Cover a
   foreground return, pull, repeated retry, a delayed page append,
   unmount and driver changes. Keep all tests on synthetic accounts.
2. Give every replacement read a new generation tied to the driver.
   Use the same refresh path for focus, mount, pull and retry. Fetch
   the summary and first page together. Only update rows, total, error
   or loading flags for the current driver and generation. Invalidate
   old appends on refresh and discard outstanding reads on unmount.
3. Clear the list error on a current success. If just the summary
   fails, avoid showing a stale total with new comments. Keep the
   existing visibility and driver filters, ordering, translated tags,
   pagination and report flow. No database, permissions or rating
   calculation changes are proposed.
4. Verify under slow network on iOS and Android. Return to the profile,
   compare comments and total, test a genuinely empty list, retry,
   and change accounts in an approved environment. Do not file real
   review reports. Check authorization separately before release.

## Verification commands for the reviewer

```sh
pnpm --filter @tricigo/driver exec vitest run driverReviewReads.screen reviews.screen --maxWorkers=1
pnpm --filter @tricigo/driver exec vitest run --maxWorkers=2
pnpm --filter @tricigo/driver check-types
pnpm --filter @tricigo/driver lint
pnpm check:i18n
```

The two focused files passed seven tests. The driver suite passed
1,618 tests in 177 files. In a disposable copy, reverse the visibility
filter or sort order, append instead of replacing rows, skip summary
refresh or omit the retry request. Those changes independently failed
1, 1, 2, 1 and 1 of the four new cases. Restoring the source passed all four.

For the separate failure checks, append the following to a disposable
copy of `apps/driver/src/screens/__tests__/driverReviewReads.screen.test.tsx`
and rerun the first command. The file then has five failing probes and
four passing controls. Remove the diagnostic output when promoting
cases to permanent regression tests.

```tsx

import { writeFileSync } from 'node:fs';
function snapshot(key: string) {
  const result = {
    key,
    listReads: reads(list).length,
    summaryReads: reads(summary).length,
    text: screenText(),
  };
  writeFileSync('driver-reviews-' + key + '.json', JSON.stringify(result, null, 2));
}

it.each(['focus', 'manual'])('restores the list and summary on %s', async event => {
  answer(1);
  backend.onPath(list, () => json({ message: 'Temporal' }, { status: 503 }));
  await renderScreen(DriverReviewsScreen);
  const retry = await waitFor(() => getButton(/Reintentar/i));
  const n = reads(list).length;
  answer(2, 1);
  if (event === 'focus') await refocus();
  else await press(retry);
  await flush();
  snapshot(event);
  expect(reads(list).length).toBeGreaterThan(n);
  expect.soft(screenText()).toContain(review(2).comment);
  expect.soft(screenText()).toContain('2 reseñas');
});

it.each(['rows','error','summary'])('ignores a late %s response', async event => {
  answer(1);
  await renderScreen(DriverReviewsScreen);
  await waitFor(() => expect(screenText()).toContain(review(1).comment));
  let release!: (r: Response) => void;
  const slow = new Promise<Response>(resolve => { release = resolve; });
  const delayed = event === 'summary' ? summary : list;
  const n = reads(delayed).length;
  backend.onPath(delayed, () => slow);
  await refocus();
  expect(reads(delayed)).toHaveLength(n + 1);
  answer(3, 2);
  await refocus();
  expect(screenText()).toContain(review(3).comment);
  expect(screenText()).toContain('2 reseñas');
  await act(async () => {
    release(event === 'error' ? json({ message: 'Temporal' }, { status: 503 })
      : event === 'summary' ? totals(1) : json([review(1)]));
  });
  await flush();
  snapshot(event);
  expect.soft(screenText()).toContain(review(3).comment);
  expect.soft(screenText()).not.toContain(review(1).comment);
  expect.soft(screenText()).toContain('2 reseñas');
});
```

## Plan review

Independent reviewer: Claude Code, on branch
`claude/tg217-218-driver-reviews` (base `origin/master`). The plan was
written by Codex in PR #1602.

Premises checked against `apps/driver/app/profile/reviews.tsx` and
`reviewService` (`packages/api/src/services/review.service.ts`):

- Confirmed: `fetchReviews` sets rows and pagination on success but
  never clears `error`; only the retry handler did.
- Confirmed: retry called `fetchReviews(0, true)` without
  `getReviewSummary`, so the total stayed at the value before the outage.
- Confirmed: mount, focus/foreground (`useRefreshOnFocus`) and pull each
  started independent reads, and every `.then(setSummary)` and every
  list result wrote state unconditionally, so the last answer to
  arrive won, not the last request.
- Confirmed: the service is stateless (`getReviewsForUser` filters
  `reviewee_id` and `is_visible`, orders by `created_at desc`;
  `getReviewSummary` calls the two RPCs). No service change is needed.

What was adapted from the proposal:

1. One `refresh()` with a generation counter (`useRef`) replaces the
   three call sites (mount effect, focus, pull) and retry. It reads the
   first page and the summary with `Promise.allSettled` and applies both
   in one step, only if its generation is still the newest. A late
   success, a late 503 and a late summary are all ignored.
2. A current list success clears the error. A current summary failure
   sets the summary to `null` (header hidden) instead of keeping an
   older total next to newer comments.
3. Page appends (`onEndReached`) capture the current generation and are
   dropped if a refresh started meanwhile. Unmount bumps the
   generation so outstanding reads never write.
4. Not done here: driver change while mounted is covered by the
   generation (a new `userId` triggers `refresh`), but there is no
   dedicated test for it; a delayed append test was skipped because
   jsdom does not drive `onEndReached`. The device checks in step 4
   (slow network on iOS and Android) remain manual.
5. Report action, ratings, dispatch, permissions and the service are
   untouched.

Tests: five new cases in
`apps/driver/src/screens/__tests__/driverReviewReads.screen.test.tsx`
(late list, late list 503, late summary, focus after a 503, retry
renewing both reads). All five failed on `origin/master` and pass with
the fix; the existing seven still pass.
