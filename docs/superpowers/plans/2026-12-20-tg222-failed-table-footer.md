# TG-222 · Keep the pagination summary quiet after a read failure

## Goal and plan

Reproduce [the failed filtered list](https://edua56621636.atlassian.net/browse/TG-222)
with synthetic HTTP. A successful count must never make a failed row
read look empty. A genuine empty result must still announce its state.
Previous should recover from a failure beyond page one. Retry must retain
the city and date and restore the summary on success.

Resume the shared table tests and fix from `a7e99b4d` and `cfd74c51`
on current master. Keep current wrapping styles. Check the exact date
and city case across all four simulated roles and verify the live
region after recovery. Do not modify any page, hook, service, permission,
count, locale or query. The later commits for separate footer consumers
are outside this scope.

## Verification commands for the reviewer

```sh
(cd apps/admin && pnpm exec vitest run --no-cache --maxWorkers=1 tableFailedRead.screen panelDataComponents.screen panelPaging.screen panelLists.screen panelPagination.screen userDirectoryFilters.screen)
(cd apps/admin && pnpm exec tsc --noEmit --incremental false)
node scripts/check-i18n-parity.mjs
node scripts/review-areas.mjs --base origin/master
```

## Reproduction and evidence

1. Open the rides list with synthetic data. Select **Desde** on
   2026-12-31 and city **North**. Let the row GET fail with HTTP 400.
   Release a delayed HEAD count of one. The load error and Retry must
   remain visible. The live region must be empty and no page position
   should appear.
2. Allow the next GET to succeed. Choose Retry. Both the count and the
   row request must still carry the North city ID and Havana day boundary.
   Expect only the matching row and the one-of-one summary. Repeat with
   operator, marketing, admin and super_admin roles supplied by the test.
3. Fail page two. Verify Previous restores page one, then retry the failed
   page and navigate in both directions. Separately return a successful
   empty response. This is when the no-results label should appear.

On `757db753` five of eight original cases and all four delayed-count
cases failed. After the change, all 12 passed within 70 focused tests.
A disposable copy with [#1612](https://github.com/AgenciaSeniors/TriciGo/pull/1612)
at `b84eba4f` and the shared table color adjustment from
[#1076](https://github.com/AgenciaSeniors/TriciGo/pull/1076) at
`5b8072f4` passed all 21 tests across both regression suites.

[Before](../../qa/2026-12-20-tg222-table-failure-before.png) and
[after](../../qa/2026-12-20-tg222-table-failure-after.png) show the
shared table in an offline Chromium fixture. At 360 and 1024 px, in
both themes, load the component with a failed read, zero visible rows
and a total of one or no known total. Retry with one row or a successful
empty response. All 16 combinations incorrectly announced an empty
list on the baseline. All 16 kept the live region quiet on failure and
restored the appropriate summary after retry on the corrected build.

## Design and boundaries

Rides, Users and Segments all use the current `DataTable` error and
retry slots described in [the panel redesign](../../../LUCIA_REDESIGN.md).
The footer retains the original buttons, wrapping and live region.
No classes, card layouts, legacy widgets or loading states were introduced.
The fix covers tables that pass their error to the shared component.
The protected routes and services remain unchanged. Standalone footers
in pricing and receipts and the custom error slot in incomplete driver
registrations require separate work. The tests did not use live
sessions, a physical phone or a screen reader.
