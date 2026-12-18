# TG-12 · Driver trip history after a slow or failed read

## Scope

Sections 10 and 14. Exercise the driver tab and the real history service
using a fake HTTP backend. The route, driver store and services map to
access, dispatch and money. Apply those checklists and the general one.
Do not change production code, trigger an export, write a ride or change
earnings. A device round remains pending.

## Plan

1. Verify that the completed filter includes disputed rides. Check the
   driver filter, newest-first order, range of each page, changing the
   filter, clearing it and an empty history. Check row identity across
   pages and that a late next page cannot replace a newer filter.
2. Verify recovery after failure on the first page. Probe page boundaries
   and delayed focus reads separately. Use explicit gates and inspect both
   the on-screen result and the request order. Avoid locking in defects.
3. Break the read and list contracts in a disposable copy to prove the
   tests detect regressions. Rerun on original code, run the driver suite,
   types, lint, translations and PR gate. Record separate defects in Jira
   with synthetic evidence and specify the missing device coverage.

## Evidence on f2cdfe01

The six new QA tests exercise normal behavior independently of any
proposed fix. In a disposable copy, restore the source after each row
and run `vitest run driverTripPages.screen` in apps/driver.

| Temporary regression | Failing cases out of six |
| --- | ---: |
| Always request completed only | 6 |
| Start page two at offset 21 | 3 |
| Append every row without checking earlier IDs | 1 |
| Retry by setting the current page to zero without a read | 1 |
| Ignore effect cleanup when appending a late result | 1 |

All 28 tests in driverTripPages, tripsCardGrouping and tripHistoryStatus
passed against unmodified application code.

## Additional diagnostics

[Captured synthetic output](2026-12-18-tg12-driver-trip-pages.png).
In two independent runs, five of nine probes failed on the screen in
`apps/driver/app/(tabs)/trips.tsx`. Four controls passed. Use the new
test's fixtures and setup in a disposable driver screen test. Increase
initialNumToRender to 60 for the third page. A 40-row rendering window
cannot show row 41 in jsdom. All reads use fake HTTP. No export or
server update was attempted.

### TG-208 · Most recent request

1. Return trip 1 for the initial completed reads. Expand filters. Register
   a promise for the next rides GET. Call `refocusScreens()` inside React
   `act`. Confirm the pending query includes completed and disputed.
2. Return canceled trip 41 for the next GET and press the canceled chip.
   Verify its query and visible card. Release the previous promise with
   completed trip 2. Flush React updates. Trip 2 replaces trip 41. Repeat
   with a 503 instead and the previous error hides the new list.
3. Before releasing that promise, select completed again and return trip
   43. Verify trip 43 appears. When the first response arrives it replaces
   trip 43 with trip 2. Matching only the status would miss this order.
4. Separately fail all initial reads with 503. Select canceled with a
   successful reply. The error remains. Using Retry instead restores the
   list. A filter change without a late response or prior failure works.

The effect cleanup protects its own result, but focus and pull-to-refresh
use separate state writes. The successful filter effect does not clear a
previous error. The probes above exercise focus and filter, not a native
pull gesture.

### TG-209 · More trips after overlapping pages

1. Prepare 41 rows ordered by decreasing creation time. Serve the first
   20. Insert a newer row at the front of the fixture. Slice subsequent
   replies by the requested offset and limit.
2. Press Load more. Offset 20 now returns trips 20 through 39. There are
   39 distinct cards. The repeated trip is correctly deduplicated, but
   Load more disappears. Trips 40 and 41 are still in the fixture.
3. With the original 41 rows and no insertion the second page contains
   trips 21 through 40. Load more requests offset 40 and shows trip 41.
   With only 39 rows the second response has 19 and the button hides.

Both the footer and loadMore currently infer exhaustion from the number
of unique cards. A full overlapping page and a short page can produce the
same number of cards and require different behavior.

## Proposed correction after independent review

1. Turn the five failing probes into regression tests before editing the
   screen. Keep the four controls. Add disjoint and overlapping full
   pages followed by empty responses, repeated taps, a failed next page,
   retry, loss of the current driver profile and late refresh results.
2. Use one read path for initial load, changes of driver or filters, focus,
   foreground, pull, retry and pagination. Scope results to the current
   driver and filter generation. Give each replacement read a new sequence.
   Invalidate older appends on replacement, driver change and unmount.
   Only the current request may commit rows, errors or loading flags.
   Clear obsolete errors on a new read and successful recovery. Keep the
   initial focus and mount effects from racing or requesting twice.
3. Keep the last successfully consumed page separate from the visible
   unique rows. Derive whether another page can be requested from the
   raw response length before deduplication. Advance only on success.
   One in-flight append at a time. Use one condition for the footer and
   its handler. A full page may be followed by one empty request. Keep
   the existing first-page retry behavior and never mix drivers or
   present stale rows for export.
4. Preserve driver scoping, paid/disputed status handling, order, pricing
   snapshots and sharing behavior. No API, database, CSV or earnings
   changes. Offset pagination cannot provide a stable snapshot across
   arbitrary server changes. Consider keyset pagination separately if
   stronger guarantees are needed.
5. Verify the driver suite, types, lint, locale parity and PR gate. Repeat
   with slow connectivity on Android and iOS, including backgrounding,
   scrolling past 40, changing filters and refreshing an active tab.
   Validate real authorization separately in an approved environment.
   Perform area reviews and independent code review before release.

## Plan review

Work ID `tg208-209-trip-pages-plan`. The proposed screen change maps to
access, dispatch and money. Independent review is pending. This branch
contains only passing QA tests and documentation. No verdict issued.
