# TG-13 — Rider history status and pagination

## Plan

The [QA plan](../../qa/plan-2.0.0.md) includes “Mis viajes” in the rider round. Start at `90262412` with a read-only check of the native history tab. The existing filter screen test covers service and payment choices. The tab refresh tests exercise paging against a stubbed service. This pass combines the status controls, actual history query builder and rendered list.

1. Use fictional history rows and simulated HTTP GETs. Check the distinction between an account with no rides and a filter with no matches. Clear the filter and check the request and rows together.
2. Check that a full filtered page offers another read, that changing status restarts at the first page and that a delayed page from the previous status cannot replace the new results.
3. Fail a filtered page and retry. Verify that the status survives recovery and that overlapping or empty pages neither duplicate nor discard the visible history.
4. Run deliberate regressions in a disposable client copy. Verify the original with focused and full client tests, type checks, lint, translations and the PR gate. Report any distinct defect separately with reproduction steps.

The tab classifies as dispatch. The ride service and imported dependencies also classify as access and money. Only new tests and documentation are planned. No runtime, trip, account, scheduling, fare, CSV, notification or service changes are in scope. The harness does not contact a live backend or verify a native device.

## Screen checks

[Six tests](../../../apps/client/src/screens/__tests__/rideHistoryPages.screen.test.tsx) drive the status chips, the empty list action, load more and retry. The harness records local GET requests and checks the rider ID, status, descending creation and ID order, limit of 20 and offsets. Each test checks its own requests so a failed assertion leaves screen cleanup available to the next case.

- The screen offers “Pide tu primer viaje” when the rider has no prior rides. A canceled filter with no matches offers “Limpiar filtros”. Using that action restores the unfiltered query and the disputed ride.
- A second page containing rides 20 and 21 shows ride 20 once and adds ride 21. An empty final page keeps the earlier rides. Both hide the load button.
- After a simulated 503 at offset 20, retry uses offset 0 with the same canceled filter and replaces the old rows.
- Switching to completed rides while offset 20 is pending requests offset 0. Releasing the earlier canceled response leaves only the completed result on screen.

The tests mount up to 40 rows of the original FlatList because jsdom lacks scroll geometry. This verifies row content and actions. Native scrolling, clipping, network conditions and server authorization remain outside this check.

## Regression evidence

In a separate copy of the client, change one branch of the native [history tab](../../../apps/client/app/(tabs)/rides.tsx) at a time, run `pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 rideHistoryPages.screen` and restore the file between runs.

| Temporary change | Failing cases out of six | Observable result |
| --- | ---: | --- |
| Invert the empty-list test for active filters | 2 | The two empty states show the wrong action. |
| Omit the status argument to the history service | 5 | Requests still include all three statuses after a selection. |
| Append the response directly instead of deduplicating by ID | 1 | Two buttons appear for ride 20. |
| Accept a history response without checking generation and sequence | 1 | Ride 42 from the canceled page appears under completed rides. |

## Validation

The full client run passed 1,970 tests in 202 files with two workers. The focused run below passed all 47 tests in three files after the request assertions moved into each case. Client type checks and translation parity passed. Client lint reported 63 warnings in other files and no errors. No new application defect surfaced in these scenarios.

```sh
pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 rideHistoryPages.screen rideHistoryFilters.screen tabsRefreshOnFocus.test
pnpm --filter @tricigo/client exec vitest run --maxWorkers=2
pnpm --filter @tricigo/client check-types
pnpm --filter @tricigo/client lint
pnpm check:i18n
```
